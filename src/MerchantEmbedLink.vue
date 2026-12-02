<script setup lang="ts">
import type { DemoConfig } from "../shared/types.ts";

const props = defineProps<{ config: DemoConfig }>();
const url = new URL(
  location.pathname + location.search,
  props.config.hostOrigin,
).href;
</script>
<template><a class="button primary" :href="url">进入通道工作台</a></template>
