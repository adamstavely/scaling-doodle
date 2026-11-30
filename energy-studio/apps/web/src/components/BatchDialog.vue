<script setup lang="ts">
import { Download, ImagePlus, Trash2 } from 'lucide-vue-next';
import { computed, onMounted, ref, watch } from 'vue';
import { serverAvailable } from '@/lib/api';
import { runBatch, type BatchFormat } from '@/lib/batch';
import { runExport } from '@/lib/export';
import { state } from '@/lib/state';

// tc-dialog renders its body itself: this element is handed to it as `content` once mounted.
const body = ref<HTMLElement>();
const content = ref<HTMLElement | null>(null);
onMounted(() => (content.value = body.value ?? null));

const fileEl = ref<HTMLInputElement>();
const files = ref<File[]>([]);
const format = ref<BatchFormat>('jpeg');
const protect = ref(false);
const server = ref<boolean | null>(null);
const dropActive = ref(false);

const formats = [
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG' },
  { value: 'webp', label: 'WebP' },
];

// Check the server each time the dialog opens: it decides full resolution and subject protection.
watch(
  () => state.showBatch,
  async (open) => {
    if (!open) return;
    server.value = null;
    server.value = await serverAvailable();
  },
);

function add(list: Iterable<File>) {
  const images = [...list].filter((f) => f.type.startsWith('image/'));
  files.value = [...files.value, ...images];
}
function onFiles(e: Event) {
  add((e.target as HTMLInputElement).files ?? []);
  (e.target as HTMLInputElement).value = '';
}
function onDrop(e: DragEvent) {
  dropActive.value = false;
  add(e.dataTransfer?.files ?? []);
}

const note = computed(() => {
  if (server.value === null) return 'Checking the server…';
  if (!server.value) return 'The server is not reachable, so images are rendered in this browser without subject protection.';
  return 'Rendered on the server at full resolution.';
});

async function go() {
  const opts = { files: files.value, format: format.value, protect: protect.value && !!server.value, server: !!server.value };
  state.showBatch = false;
  await runExport(() => runBatch(opts), false);
  files.value = [];
}
</script>

<template>
  <tc-dialog
    label="Batch apply"
    description="Apply the current look to several photos and download them in one zip"
    close-label="Cancel"
    size="sm"
    :open="state.showBatch"
    :content="content"
    @tc-open-change.self="(e: CustomEvent<{ open: boolean }>) => (state.showBatch = e.detail.open)"
  />
  <div class="es-visually-hidden">
    <div ref="body" class="batch">
      <input ref="fileEl" type="file" accept="image/*" multiple hidden @change="onFiles" />
      <div
        class="drop"
        :class="{ active: dropActive }"
        @dragover.prevent="dropActive = true"
        @dragleave.self="dropActive = false"
        @drop.prevent="onDrop"
      >
        <tc-button variant="secondary" label="Choose images" @click="fileEl?.click()">
          <ImagePlus slot="icon" />
        </tc-button>
        <p class="es-note">or drop them here</p>
      </div>

      <template v-if="files.length">
        <div class="head">
          <span class="count">{{ files.length }} {{ files.length === 1 ? 'image' : 'images' }}</span>
          <tc-button variant="ghost" size="sm" label="Clear" @click="files = []">
            <Trash2 slot="icon" />
          </tc-button>
        </div>
        <ul class="list">
          <li v-for="(f, i) in files" :key="i" class="es-note">{{ f.name }}</li>
        </ul>
      </template>

      <tc-radio-group
        label="Format"
        :options="formats"
        :value="format"
        @tc-value-change="(e: CustomEvent<{ value: BatchFormat }>) => (format = e.detail.value)"
      />
      <!-- Shown once the server is known to answer: Trench Coat's switch inside a dialog misses a disabled change. -->
      <tc-switch
        v-if="server"
        label="Protect each subject"
        description="Finds the main subject in every photo, keeps it in front of the streaks and centres the crop on it. Slower."
        :value="protect"
        @tc-value-change="(e: CustomEvent<{ value: boolean }>) => (protect = e.detail.value)"
      />
      <p class="es-note">Uses the current look, aspect ratio and canvas margin. {{ note }}</p>

      <tc-button variant="primary" :label="`Render ${files.length || ''} and download`" :disabled="!files.length" @click="go">
        <Download slot="icon" />
      </tc-button>
    </div>
  </div>
</template>

<style scoped>
.batch {
  display: grid;
  gap: var(--es-space-field);
}
.drop {
  display: grid;
  justify-items: center;
  gap: var(--tc-space-1-5);
  padding: var(--tc-space-5);
  border-radius: var(--es-radius-tile);
  outline: var(--es-size-drop-outline) dashed var(--tc-border-strong);
  outline-offset: calc(-1 * var(--es-size-drop-outline));
}
.drop.active {
  background: var(--es-color-drop);
  outline-color: var(--es-color-drop-outline);
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.count {
  font-weight: var(--tc-font-weight-medium);
}
.list {
  max-height: var(--es-size-batch-list);
  overflow: auto;
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: var(--tc-space-0-5);
}
</style>
