<script setup lang="ts">
import { type Media, slotNames } from "./replica-media.ts";

defineProps<{ slots: Array<Media | null>; indices: number[] }>();
const emit = defineEmits<{
  choose: [index: number, file: File];
  remove: [index: number];
}>();
function select(event: Event, index: number) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) emit("choose", index, file);
  input.value = "";
}
</script>
<template>
  <div class="rp-slots">
    <div v-for="i in indices" :key="i" class="rp-slot">
      <label>
        <img v-if="slots[i]" :src="slots[i]?.url" :alt="slotNames[i]">
        <template v-else><b>+</b><small>{{ slotNames[i] }}</small></template>
        <input type="file" accept="image/jpeg,image/png,image/webp" :aria-label="'选择'+slotNames[i]" @change="select($event,i)">
      </label>
      <button v-if="slots[i]" type="button" :aria-label="'移除'+slotNames[i]" @click="emit('remove',i)">×</button>
    </div>
  </div>
</template>
