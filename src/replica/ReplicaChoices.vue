<script setup lang="ts">
defineProps<{
  label: string;
  name: string;
  options: ReadonlyArray<{ value: string; label: string; hint?: string }>;
}>();
const model = defineModel<string>({ required: true });
</script>

<template>
  <fieldset class="rp-option">
    <legend>{{ label }}</legend>
    <div class="rp-choices">
      <label v-for="o in options" :key="o.value">
        <input v-model="model" type="radio" :name="name" :value="o.value">
        <span>{{ o.label }}<small v-if="o.hint">{{ o.hint }}</small></span>
      </label>
    </div>
  </fieldset>
</template>
