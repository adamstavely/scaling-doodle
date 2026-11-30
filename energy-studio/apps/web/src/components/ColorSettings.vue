<script setup lang="ts">
import type { BlendMode } from '@energy-studio/core';
import { computed, ref } from 'vue';
import { state } from '@/lib/state';
import SettingSlider from './SettingSlider.vue';

type End = 'tintStart' | 'tintEnd';
const ends: { value: End; label: string }[] = [
  { value: 'tintStart', label: 'At the axis' },
  { value: 'tintEnd', label: 'At the far end' },
];
const editing = ref<End>('tintStart');

// The picker's swatches: colors that read well as light trails.
const swatches = ['#5b8cff', '#2ee6ff', '#7cff6b', '#ffd54a', '#ff6a00', '#ff3b2f', '#ff3fd2', '#a35bff', '#ffffff'];

const blends: { value: BlendMode; label: string; hint: string }[] = [
  { value: 'normal', label: 'Normal', hint: 'The streaks cover the photo.' },
  { value: 'screen', label: 'Screen', hint: 'Only lightens, so the streaks glow over the photo.' },
  { value: 'add', label: 'Add', hint: 'Adds the streaks’ light to the photo: brighter than Screen.' },
  { value: 'lighten', label: 'Lighten', hint: 'Keeps whichever is lighter, the photo or the streak.' },
  { value: 'overlay', label: 'Overlay', hint: 'Boosts contrast, keeping the photo’s light and shade.' },
  { value: 'soft-light', label: 'Soft light', hint: 'A gentler Overlay.' },
  { value: 'multiply', label: 'Multiply', hint: 'Only darkens, like a colored shadow.' },
];
const blendHint = computed(() => blends.find((b) => b.value === state.effect.blend)?.hint);

function pick(e: CustomEvent<{ value: string }>) {
  // The picker may hand back #rrggbbaa; the effect takes #rrggbb.
  state.effect[editing.value] = e.detail.value.slice(0, 7);
}
</script>

<template>
  <div class="settings">
    <section class="group">
      <h3 class="es-heading">Streak color</h3>
      <SettingSlider v-model="state.effect.hue" label="Hue shift (°)" :min="-180" :max="180" />
      <SettingSlider v-model="state.effect.saturation" label="Saturation (%)" :max="200" :scale="100" />
      <SettingSlider
        v-model="state.effect.glow"
        label="Glow (%)"
        :scale="100"
        description="Brightens the streaks where they leave the axis."
      />
    </section>

    <section class="group">
      <h3 class="es-heading">Tint</h3>
      <SettingSlider
        v-model="state.effect.tintAmount"
        label="Tint strength (%)"
        :scale="100"
        description="Colors the streaks with a gradient from the axis to their far end, keeping their light and shade."
      />
      <div class="gradient" :class="{ off: !state.effect.tintAmount }">
        <span class="swatch" :style="{ '--swatch': state.effect.tintStart }" />
        <span class="ramp" :style="{ '--from': state.effect.tintStart, '--to': state.effect.tintEnd }" />
        <span class="swatch" :style="{ '--swatch': state.effect.tintEnd }" />
      </div>
      <tc-segmented-control
        size="sm"
        full-width
        aria-label="Which end of the tint to change"
        :options="ends"
        :value="editing"
        @tc-value-change="(e: CustomEvent<{ value: End }>) => (editing = e.detail.value)"
      />
      <tc-color-picker
        :heading="editing === 'tintStart' ? 'Tint at the axis' : 'Tint at the far end'"
        :value="state.effect[editing]"
        :swatches="swatches"
        @tc-value-change="pick"
      />
    </section>

    <section class="group">
      <h3 class="es-heading">Blend</h3>
      <tc-select
        label="Blend mode"
        :options="blends"
        :value="state.effect.blend"
        @tc-value-change="(e: CustomEvent<{ value: BlendMode }>) => (state.effect.blend = e.detail.value)"
      />
      <p class="es-note">{{ blendHint }} The streaks-only export ignores the blend mode.</p>
      <SettingSlider v-model="state.effect.opacity" label="Opacity (%)" :scale="100" />
    </section>

    <section class="group">
      <h3 class="es-heading">Texture</h3>
      <SettingSlider v-model="state.effect.grain" label="Grain (%)" :scale="100" description="Film grain over the streaks." />
      <SettingSlider
        v-model="state.effect.softness"
        label="Softness (%)"
        :scale="100"
        description="Blurs the streaks into smooth trails."
      />
      <SettingSlider
        v-model="state.effect.rgbSplit"
        label="Color split (%)"
        :scale="100"
        description="Pulls the red and blue apart across the streaks, for colored fringes."
      />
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
.gradient {
  display: flex;
  align-items: center;
  gap: var(--tc-space-2);
  transition: opacity var(--tc-duration-base) var(--tc-ease-standard);
}
.gradient.off {
  opacity: var(--es-effect-disabled-opacity);
}
.swatch {
  flex: none;
  width: var(--es-size-swatch);
  height: var(--es-size-swatch);
  border-radius: var(--tc-radius-full);
  background: var(--swatch);
  box-shadow: var(--tc-shadow-control);
}
.ramp {
  flex: 1;
  height: var(--es-size-ramp);
  border-radius: var(--tc-radius-full);
  background: linear-gradient(to right, var(--from), var(--to));
  box-shadow: var(--tc-shadow-control);
}
</style>
