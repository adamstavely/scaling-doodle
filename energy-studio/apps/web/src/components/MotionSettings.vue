<script setup lang="ts">
import {
  MAX_KEYFRAMES,
  keyframeOf,
  keyframeStops,
  type KeyframeEase,
  type KeyframeStop,
  type MotionParams,
  type MotionType,
} from '@energy-studio/core';
import { Activity, Diamond, MoveHorizontal, Pause, Play, Plus, RefreshCw, Trash2, TriangleAlert, Waves } from 'lucide-vue-next';
import { computed, ref, type Component } from 'vue';
import { supportedVideoType } from '@/lib/render';
import { applyLook, state } from '@/lib/state';
import OptionTile from './OptionTile.vue';
import SettingSlider from './SettingSlider.vue';

const types: { value: MotionType; label: string; hint: string; icon: Component }[] = [
  { value: 'sweep', label: 'Sweep', hint: 'The axis travels across the frame', icon: MoveHorizontal },
  { value: 'flow', label: 'Flow', hint: 'Streak colors stream while the edge holds still', icon: Waves },
  { value: 'pulse', label: 'Pulse', hint: 'The streaks breathe in and out', icon: Activity },
  { value: 'keyframes', label: 'Keyframes', hint: 'Moves through looks you set on a timeline', icon: Diamond },
];
const loops: { value: MotionParams['loop']; label: string }[] = [
  { value: 'pingpong', label: 'Ping-pong' },
  { value: 'loop', label: 'Loop' },
];
const sizes = [
  { value: '720', label: '720 px' },
  { value: '1280', label: '1280 px' },
  { value: '1920', label: '1920 px' },
];
const hint = computed(() => types.find((t) => t.value === state.motion.type)?.hint);
const videoLength = computed(() => `Video length ${(state.motion.duration * state.videoCycles).toFixed(1)} s`);
const canRecord = !!supportedVideoType();

// ---- Keyframe timeline ----
const stops = computed(() => keyframeStops(state.motion));
const selected = ref(0);
const current = computed<KeyframeStop | undefined>(() => stops.value[selected.value]);
const eases: { value: KeyframeEase; label: string }[] = [
  { value: 'linear', label: 'Linear' },
  { value: 'ease-in', label: 'Ease in' },
  { value: 'ease-out', label: 'Ease out' },
  { value: 'ease-in-out', label: 'Smooth' },
];
const pct = (at: number) => Math.round(at * 100);

function write(next: KeyframeStop[]) {
  state.motion.keyframes = { stops: next };
}
/** Shows a keyframe's look in the preview, so it can be adjusted and updated. */
function select(i: number) {
  selected.value = i;
  const stop = stops.value[i];
  if (!stop) return;
  state.playing = false;
  applyLook({ effect: { ...state.effect, ...stop.values } });
}
/** Starts the timeline with the current look at both ends. */
function startTimeline() {
  const k = keyframeOf(state.effect);
  write([
    { at: 0, values: k },
    { at: 1, values: { ...k } },
  ]);
  selected.value = 1;
}
/** A new keyframe with the current look, half way between the selected one and its neighbor. */
function addStop() {
  const list = stops.value;
  if (list.length >= MAX_KEYFRAMES) return;
  const i = Math.min(selected.value, list.length - 2);
  const at = Math.round(((list[i].at + list[i + 1].at) / 2) * 100) / 100;
  if (at <= list[i].at || at >= list[i + 1].at) return;
  write([...list.slice(0, i + 1), { at, values: keyframeOf(state.effect) }, ...list.slice(i + 1)]);
  selected.value = i + 1;
}
function updateStop() {
  write(stops.value.map((s, i) => (i === selected.value ? { ...s, values: keyframeOf(state.effect) } : s)));
}
function removeStop() {
  if (stops.value.length <= 2) return;
  write(stops.value.filter((_, i) => i !== selected.value));
  selected.value = Math.min(selected.value, stops.value.length - 1);
}
function setEase(ease: KeyframeEase) {
  write(stops.value.map((s, i) => (i === selected.value ? { ...s, ease } : s)));
}
/** Position of the selected keyframe; it stays between its neighbors, so the order never changes. */
const position = computed({
  get: () => current.value?.at ?? 0,
  set: (at: number) => write(stops.value.map((s, i) => (i === selected.value ? { ...s, at } : s))),
});
const bounds = computed(() => {
  const list = stops.value;
  const i = selected.value;
  return { min: i > 0 ? pct(list[i - 1].at) + 1 : 0, max: i < list.length - 1 ? pct(list[i + 1].at) - 1 : 100 };
});
</script>

<template>
  <div class="settings">
    <section class="group">
      <div class="head">
        <h3 class="es-heading">Motion</h3>
        <tc-button
          variant="secondary"
          size="sm"
          :label="state.playing ? 'Pause preview' : 'Play preview'"
          :aria-pressed="state.playing"
          @click="state.playing = !state.playing"
        >
          <Pause v-if="state.playing" slot="icon" />
          <Play v-else slot="icon" />
        </tc-button>
      </div>
      <div class="tiles tiles--4">
        <OptionTile
          v-for="t in types"
          :key="t.value"
          class="type"
          :selected="state.motion.type === t.value"
          :label="t.hint"
          @select="state.motion.type = t.value"
        >
          <component :is="t.icon" class="type-icon" aria-hidden="true" />
          <span>{{ t.label }}</span>
        </OptionTile>
      </div>
      <p class="es-note">{{ hint }}</p>
    </section>

    <section v-if="state.motion.type === 'keyframes'" class="group keyframes">
      <template v-if="stops.length < 2">
        <p class="es-note">
          Put looks on a timeline and the preview moves through them in turn. Start with the current look at both ends,
          then change the settings at each keyframe.
        </p>
        <tc-button variant="secondary" size="sm" label="Start timeline" @click="startTimeline">
          <Diamond slot="icon" />
        </tc-button>
      </template>
      <template v-else>
        <div class="timeline" role="group" aria-label="Keyframe timeline">
          <span class="track" aria-hidden="true" />
          <button
            v-for="(stop, i) in stops"
            :key="i"
            type="button"
            class="marker"
            :class="{ selected: i === selected }"
            :style="{ '--at': `${stop.at * 100}%` }"
            :aria-label="`Keyframe ${i + 1}, at ${pct(stop.at)}%`"
            :aria-pressed="i === selected"
            @click="select(i)"
          >
            <Diamond class="marker-icon" aria-hidden="true" />
          </button>
        </div>
        <div class="head">
          <span class="keyframe-name">Keyframe {{ selected + 1 }} of {{ stops.length }}</span>
          <tc-button
            variant="secondary"
            size="sm"
            label="Add keyframe"
            :disabled="stops.length >= MAX_KEYFRAMES"
            @click="addStop"
          >
            <Plus slot="icon" />
          </tc-button>
        </div>
        <p class="es-note">Pick a keyframe to see its look, change any settings, then update it.</p>
        <SettingSlider v-model="position" label="Position (%)" :min="bounds.min" :max="bounds.max" :scale="100" />
        <div v-if="selected > 0" class="group">
          <span id="ease-label" class="es-note">Ease into this keyframe</span>
          <tc-segmented-control
            size="sm"
            aria-labelledby="ease-label"
            :options="eases"
            :value="current?.ease ?? 'linear'"
            @tc-value-change="(e: CustomEvent<{ value: KeyframeEase }>) => setEase(e.detail.value)"
          />
        </div>
        <div class="row">
          <tc-button variant="secondary" size="sm" label="Update to current look" @click="updateStop">
            <RefreshCw slot="icon" />
          </tc-button>
          <tc-button variant="ghost" size="sm" label="Delete" :disabled="stops.length <= 2" @click="removeStop">
            <Trash2 slot="icon" />
          </tc-button>
        </div>
      </template>
    </section>
    <SettingSlider v-else v-model="state.motion.amount" label="Intensity (%)" :scale="100" />
    <SettingSlider v-model="state.motion.duration" label="Cycle duration (s)" :min="1" :max="12" :step="0.5" />

    <section class="row">
      <tc-segmented-control
        size="sm"
        aria-label="Loop style"
        :options="loops"
        :value="state.motion.loop"
        @tc-value-change="(e: CustomEvent<{ value: MotionParams['loop'] }>) => (state.motion.loop = e.detail.value)"
      />
      <tc-switch
        label="Ease in / out"
        :value="state.motion.easing"
        @tc-value-change="(e: CustomEvent<{ value: boolean }>) => (state.motion.easing = e.detail.value)"
      />
    </section>

    <section class="group export">
      <h3 class="es-heading">Video export</h3>
      <SettingSlider v-model="state.videoCycles" label="Cycles" :min="1" :max="6" :description="videoLength" />
      <div class="group">
        <span id="long-edge" class="es-note">Long edge</span>
        <tc-segmented-control
          size="sm"
          aria-labelledby="long-edge"
          :options="sizes"
          :value="String(state.videoLongEdge)"
          @tc-value-change="(e: CustomEvent<{ value: string }>) => (state.videoLongEdge = Number(e.detail.value))"
        />
      </div>
      <p v-if="!canRecord" class="es-note warn">
        <TriangleAlert class="warn-icon" aria-hidden="true" />
        This browser can't record video. Try a recent Chrome, Edge, Firefox or Safari.
      </p>
    </section>
  </div>
</template>

<style scoped>
.settings {
  display: grid;
  gap: var(--es-space-section);
}
.group {
  display: grid;
  gap: var(--es-space-field);
}
.head,
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--tc-space-3);
  flex-wrap: wrap;
}
.tiles {
  display: grid;
  gap: var(--es-space-tile-gap);
}
.tiles--4 {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.type {
  aspect-ratio: 1;
}
.timeline {
  position: relative;
  height: var(--es-size-timeline);
  margin: 0 calc(var(--es-size-timeline-marker) / 2);
}
.track {
  position: absolute;
  inset: 50% 0 auto 0;
  height: var(--es-size-ramp);
  transform: translateY(-50%);
  border-radius: var(--tc-radius-full);
  background: var(--tc-fill-subtle);
  box-shadow: var(--tc-shadow-control);
}
.marker {
  position: absolute;
  top: 50%;
  left: var(--at);
  display: grid;
  place-items: center;
  width: var(--es-size-timeline-marker);
  height: var(--es-size-timeline-marker);
  padding: 0;
  transform: translate(-50%, -50%);
  border: 0;
  border-radius: var(--tc-radius-full);
  background: transparent;
  color: var(--tc-icon-muted);
  cursor: pointer;
}
.marker:hover {
  color: var(--tc-text-primary);
}
.marker:focus-visible {
  outline: var(--tc-focus-outline);
  outline-offset: var(--tc-focus-ring-offset);
}
.marker.selected {
  color: var(--tc-accent);
}
.marker-icon {
  width: var(--es-size-status-icon);
  height: var(--es-size-status-icon);
  fill: var(--es-color-tile);
}
.marker.selected .marker-icon {
  fill: currentColor;
}
.keyframe-name {
  font-weight: var(--tc-font-weight-medium);
}
.type-icon {
  width: var(--es-size-tile-icon);
  height: var(--es-size-tile-icon);
}
.export {
  padding-top: var(--es-space-section);
  border-top: var(--tc-hairline) solid var(--tc-border-strong);
}
.warn {
  display: flex;
  gap: var(--tc-space-1-5);
  color: var(--tc-status-warning-fg);
}
.warn-icon {
  flex: none;
  width: var(--es-size-status-icon);
  height: var(--es-size-status-icon);
  margin-top: var(--tc-space-0-5);
}
</style>
