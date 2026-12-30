// Keeps monitors that have no brightness control of their own dimmed, by
// scaling their gamma ramps through wlr-gamma-control. The levels come from a
// file of "percent<TAB>output<TAB>description" lines, read again whenever it
// changes. A monitor at 100% is left alone.
#define _GNU_SOURCE
#include <errno.h>
#include <poll.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/inotify.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#include <wayland-client.h>
#include "wlr-gamma-control-unstable-v1-client-protocol.h"

struct output {
  struct output *next;
  uint32_t global;
  struct wl_output *wl;
  char name[64];
  char description[256];
  int ready;
  struct zwlr_gamma_control_v1 *gamma;
  uint32_t size;
  int applied;
  int64_t retry_at, failed_at;
  int retry_delay;
};

struct level {
  int percent;
  char name[64];
  char description[256];
};

static struct output *outputs;
static struct zwlr_gamma_control_manager_v1 *manager;
static struct level levels[32];
static int level_count;
static char state_path[4096];

static int64_t now_ms(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

static void load_levels(void) {
  level_count = 0;
  FILE *f = fopen(state_path, "r");
  if (!f) return;
  char line[512];
  while (level_count < 32 && fgets(line, sizeof line, f)) {
    struct level *l = &levels[level_count];
    l->description[0] = 0;
    if (sscanf(line, "%d\t%63[^\t\n]\t%255[^\n]", &l->percent, l->name, l->description) >= 2) level_count++;
  }
  fclose(f);
}

// The level wanted for an output. A level saved for another monitor on the
// same connector does not count.
static int wanted(struct output *o) {
  for (int i = 0; i < level_count; i++) {
    struct level *l = &levels[i];
    if (strcmp(l->name, o->name)) continue;
    if (l->description[0] && strncmp(o->description, l->description, strlen(l->description))) continue;
    if (l->percent < 1) return 1;
    if (l->percent > 100) return 100;
    return l->percent;
  }
  return 100;
}

static void release(struct output *o) {
  if (o->gamma) zwlr_gamma_control_v1_destroy(o->gamma);
  o->gamma = NULL;
  o->size = 0;
  o->applied = 100;
}

static void send_ramp(struct output *o, int percent) {
  size_t bytes = (size_t)o->size * 3 * sizeof(uint16_t);
  int fd = memfd_create("mg-soft-brightness", MFD_CLOEXEC);
  if (fd < 0 || ftruncate(fd, bytes) < 0) {
    perror("ramp");
    if (fd >= 0) close(fd);
    return;
  }
  uint16_t *ramp = mmap(NULL, bytes, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
  if (ramp == MAP_FAILED) {
    perror("ramp");
    close(fd);
    return;
  }
  for (uint32_t i = 0; i < o->size; i++) {
    double step = o->size > 1 ? (double)i / (o->size - 1) : 1.0;
    uint16_t value = (uint16_t)(65535.0 * step * percent / 100.0 + 0.5);
    ramp[i] = ramp[o->size + i] = ramp[2 * o->size + i] = value;
  }
  munmap(ramp, bytes);
  zwlr_gamma_control_v1_set_gamma(o->gamma, fd);
  close(fd);
  o->applied = percent;
  fprintf(stderr, "%s: %d%%\n", o->name, percent);
}

static void apply(struct output *o);

static void gamma_size(void *data, struct zwlr_gamma_control_v1 *gamma, uint32_t size) {
  struct output *o = data;
  o->size = size;
  apply(o);
}

// The compositor took the control away: another program holds this output's
// gamma, or the output changed under it. Try again, more slowly each time.
static void gamma_failed(void *data, struct zwlr_gamma_control_v1 *gamma) {
  struct output *o = data;
  int64_t now = now_ms();
  release(o);
  if (now - o->failed_at > 60000) o->retry_delay = 0;
  o->failed_at = now;
  o->retry_delay = o->retry_delay ? o->retry_delay * 2 : 1000;
  if (o->retry_delay > 30000) o->retry_delay = 30000;
  o->retry_at = now + o->retry_delay;
  fprintf(stderr, "%s: gamma control lost, trying again in %d ms\n", o->name, o->retry_delay);
}

static const struct zwlr_gamma_control_v1_listener gamma_listener = { gamma_size, gamma_failed };

static void apply(struct output *o) {
  if (!o->ready || !manager) return;
  int want = wanted(o);
  if (want >= 100) {
    if (o->gamma) fprintf(stderr, "%s: 100%%\n", o->name);
    release(o);
    o->retry_at = 0;
    return;
  }
  if (!o->gamma) {
    if (o->retry_at) return;
    o->gamma = zwlr_gamma_control_manager_v1_get_gamma_control(manager, o->wl);
    zwlr_gamma_control_v1_add_listener(o->gamma, &gamma_listener, o);
    return;
  }
  if (o->size && o->applied != want) send_ramp(o, want);
}

static void output_geometry(void *d, struct wl_output *w, int32_t x, int32_t y, int32_t pw, int32_t ph, int32_t sp, const char *make, const char *model, int32_t t) {}
static void output_mode(void *d, struct wl_output *w, uint32_t flags, int32_t width, int32_t height, int32_t refresh) {}
static void output_scale(void *d, struct wl_output *w, int32_t factor) {}
static void output_name(void *d, struct wl_output *w, const char *name) {
  struct output *o = d;
  snprintf(o->name, sizeof o->name, "%s", name);
}
static void output_description(void *d, struct wl_output *w, const char *description) {
  struct output *o = d;
  snprintf(o->description, sizeof o->description, "%s", description);
}
static void output_done(void *d, struct wl_output *w) {
  struct output *o = d;
  o->ready = 1;
  apply(o);
}
static const struct wl_output_listener output_listener = {
  output_geometry, output_mode, output_done, output_scale, output_name, output_description,
};

static void registry_global(void *d, struct wl_registry *registry, uint32_t global, const char *interface, uint32_t version) {
  if (!strcmp(interface, wl_output_interface.name) && version >= 4) {
    struct output *o = calloc(1, sizeof *o);
    o->global = global;
    o->applied = 100;
    o->wl = wl_registry_bind(registry, global, &wl_output_interface, 4);
    wl_output_add_listener(o->wl, &output_listener, o);
    o->next = outputs;
    outputs = o;
  } else if (!strcmp(interface, zwlr_gamma_control_manager_v1_interface.name)) {
    manager = wl_registry_bind(registry, global, &zwlr_gamma_control_manager_v1_interface, 1);
    for (struct output *o = outputs; o; o = o->next) apply(o);
  }
}

static void registry_global_remove(void *d, struct wl_registry *registry, uint32_t global) {
  for (struct output **link = &outputs; *link; link = &(*link)->next) {
    struct output *o = *link;
    if (o->global != global) continue;
    *link = o->next;
    release(o);
    wl_output_release(o->wl);
    free(o);
    return;
  }
}

static const struct wl_registry_listener registry_listener = { registry_global, registry_global_remove };

int main(int argc, char **argv) {
  char directory[4096];
  if (argc > 1) {
    snprintf(directory, sizeof directory, "%s", argv[1]);
  } else {
    const char *state = getenv("XDG_STATE_HOME");
    const char *home = getenv("HOME");
    if (state && *state) snprintf(directory, sizeof directory, "%s/mg-soft-brightness", state);
    else snprintf(directory, sizeof directory, "%s/.local/state/mg-soft-brightness", home ? home : "");
  }
  mkdir(directory, 0755);
  snprintf(state_path, sizeof state_path, "%.4000s/levels", directory);

  int watch = inotify_init1(IN_CLOEXEC | IN_NONBLOCK);
  if (watch < 0 || inotify_add_watch(watch, directory, IN_CLOSE_WRITE | IN_MOVED_TO | IN_DELETE) < 0) {
    perror(directory);
    return 1;
  }
  load_levels();

  struct wl_display *display = wl_display_connect(NULL);
  if (!display) {
    fprintf(stderr, "no Wayland display\n");
    return 1;
  }
  struct wl_registry *registry = wl_display_get_registry(display);
  wl_registry_add_listener(registry, &registry_listener, NULL);
  wl_display_roundtrip(display);
  if (!manager) {
    fprintf(stderr, "the compositor has no wlr-gamma-control\n");
    return 1;
  }

  struct pollfd fds[2] = { { wl_display_get_fd(display), POLLIN, 0 }, { watch, POLLIN, 0 } };
  for (;;) {
    while (wl_display_prepare_read(display) != 0) wl_display_dispatch_pending(display);
    if (wl_display_flush(display) < 0 && errno != EAGAIN) break;

    int timeout = -1;
    int64_t now = now_ms();
    for (struct output *o = outputs; o; o = o->next) {
      if (!o->retry_at) continue;
      int64_t wait = o->retry_at > now ? o->retry_at - now : 0;
      if (timeout < 0 || wait < timeout) timeout = (int)wait;
    }

    if (poll(fds, 2, timeout) < 0 && errno != EINTR) {
      wl_display_cancel_read(display);
      break;
    }
    if (fds[0].revents & POLLIN) {
      if (wl_display_read_events(display) < 0) break;
    } else {
      wl_display_cancel_read(display);
    }
    if (fds[0].revents & (POLLERR | POLLHUP)) break;
    if (wl_display_dispatch_pending(display) < 0) break;

    if (fds[1].revents & POLLIN) {
      char events[4096];
      while (read(watch, events, sizeof events) > 0) {}
      load_levels();
      for (struct output *o = outputs; o; o = o->next) {
        o->retry_at = 0;
        o->retry_delay = 0;
        apply(o);
      }
    }

    now = now_ms();
    for (struct output *o = outputs; o; o = o->next) {
      if (o->retry_at && now >= o->retry_at) {
        o->retry_at = 0;
        apply(o);
      }
    }
  }
  return 1;
}
