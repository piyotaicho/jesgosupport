<script setup lang="ts">
import ProgressBar from './ProgressBar.vue'

interface Props {
  visible?: boolean
  closeDelay?: number
  title?: string
  index: number
  max: number
}

const {
  visible = true,
  closeDelay = 800,
  title = 'ダイアログ',
  index, max
} = defineProps<Props>()

const emit = defineEmits<{
  (e: 'cancel'): void
}>()

const onCancel = () => {
  emit('cancel')
}
</script>

<template>
  <el-dialog
    :model-value="visible"
    :close-delay="closeDelay"
    :title="title"
    :show-close="false"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    style="width: 23rem;"
    >
    <slot></slot>
    <ProgressBar :index="index" :length="max" @cancel="onCancel"/>
  </el-dialog>
</template>
