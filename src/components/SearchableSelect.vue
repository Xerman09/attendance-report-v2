<template>
  <div
    ref="rootRef"
    class="ss-root"
    :class="[`ss-size-${size}`, { 'ss-open': isOpen, 'ss-disabled': disabled }]"
  >
    <button
      ref="triggerRef"
      type="button"
      class="ss-trigger"
      :disabled="disabled"
      :aria-expanded="isOpen"
      aria-haspopup="listbox"
      @click="toggleOpen"
      @keydown="onTriggerKeydown"
    >
      <span class="ss-value" :class="{ 'ss-placeholder': !selectedOption }">
        {{ selectedOption ? selectedOption.label : placeholder }}
      </span>
      <svg
        class="ss-chevron"
        :class="{ 'ss-chevron-open': isOpen }"
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M5.5 7.5L10 12L14.5 7.5"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </button>

    <Teleport to="body">
      <div
        v-if="isOpen"
        ref="panelRef"
        class="ss-panel"
        :style="panelStyle"
        @mousedown.stop
        @click.stop
      >
        <div class="ss-search-wrap">
          <svg class="ss-search-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path
              d="M9 15.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm6.5 0L18 18"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <input
            ref="searchInputRef"
            v-model="searchQuery"
            type="text"
            class="ss-search-input"
            :placeholder="searchPlaceholder"
            @keydown="onSearchKeydown"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="ss-clear-btn"
            aria-label="Clear search"
            @click="clearSearch"
          >
            &times;
          </button>
        </div>

        <ul ref="listRef" class="ss-list" role="listbox">
          <li
            v-for="(opt, idx) in filteredOptions"
            :key="opt._key"
            role="option"
            class="ss-option"
            :class="{
              'ss-option-selected': isOptionSelected(opt),
              'ss-option-active': idx === activeIndex,
              'ss-option-disabled': opt.disabled,
            }"
            :style="opt.style || undefined"
            :aria-selected="isOptionSelected(opt)"
            @mouseenter="activeIndex = idx"
            @click="selectOption(opt)"
          >
            <span class="ss-option-label">{{ opt.label }}</span>
            <svg
              v-if="isOptionSelected(opt)"
              class="ss-check"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M4.5 10.5L8 14L15.5 6.5"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </li>

          <li v-if="filteredOptions.length === 0" class="ss-empty">
            {{ emptyText }}
          </li>
        </ul>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick, onBeforeUnmount } from "vue";

const props = defineProps({
  modelValue: {
    type: [String, Number, Boolean, null],
    default: null,
  },
  options: {
    type: Array,
    default: () => [],
  },
  placeholder: {
    type: String,
    default: "Select…",
  },
  searchPlaceholder: {
    type: String,
    default: "Search…",
  },
  emptyText: {
    type: String,
    default: "No matches found",
  },
  disabled: {
    type: Boolean,
    default: false,
  },
  size: {
    type: String,
    default: "default", // 'default' | 'compact' | 'pill'
  },
});

const emit = defineEmits(["update:modelValue", "change"]);

const rootRef = ref(null);
const triggerRef = ref(null);
const panelRef = ref(null);
const searchInputRef = ref(null);
const listRef = ref(null);

const isOpen = ref(false);
const searchQuery = ref("");
const activeIndex = ref(-1);
const panelStyle = ref({});

const normalizedOptions = computed(() =>
  (props.options || []).map((item, idx) => {
    if (item && typeof item === "object" && "value" in item) {
      return {
        value: item.value,
        label: item.label != null ? String(item.label) : String(item.value ?? ""),
        searchText: item.searchText != null ? String(item.searchText) : "",
        style: item.style || null,
        disabled: Boolean(item.disabled),
        _key: `${idx}-${String(item.value)}`,
      };
    }
    return {
      value: item,
      label: String(item ?? ""),
      searchText: "",
      style: null,
      disabled: false,
      _key: `${idx}-${String(item)}`,
    };
  })
);

function isOptionSelected(opt) {
  if (opt.value === props.modelValue) return true;
  if (opt.value == null || props.modelValue == null) return false;
  return String(opt.value) === String(props.modelValue);
}

const selectedOption = computed(() =>
  normalizedOptions.value.find((o) => isOptionSelected(o)) || null
);

const filteredOptions = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return normalizedOptions.value;
  return normalizedOptions.value.filter((opt) => {
    const hay = `${opt.label} ${opt.searchText}`.toLowerCase();
    return hay.includes(q);
  });
});

function updatePanelPosition() {
  if (!triggerRef.value) return;
  const rect = triggerRef.value.getBoundingClientRect();
  const viewportH = window.innerHeight;
  const viewportW = window.innerWidth;
  const estimatedPanelH = 310;
  const spaceBelow = viewportH - rect.bottom - 8;
  const spaceAbove = rect.top - 8;
  const openUpward = spaceBelow < estimatedPanelH && spaceAbove > spaceBelow;

  const minWidth = Math.max(rect.width, 220);
  const maxWidth = Math.min(Math.max(minWidth, 340), viewportW - 16);
  let left = rect.left;
  if (left + minWidth > viewportW - 8) {
    left = Math.max(8, viewportW - minWidth - 8);
  }

  const style = {
    position: "fixed",
    left: `${left}px`,
    minWidth: `${minWidth}px`,
    maxWidth: `${maxWidth}px`,
    zIndex: 9999,
  };

  if (openUpward) {
    style.bottom = `${viewportH - rect.top + 4}px`;
  } else {
    style.top = `${rect.bottom + 4}px`;
  }

  panelStyle.value = style;
}

function openDropdown() {
  if (props.disabled || isOpen.value) return;
  isOpen.value = true;
  searchQuery.value = "";
  const selIdx = filteredOptions.value.findIndex((o) => isOptionSelected(o));
  activeIndex.value = selIdx >= 0 ? selIdx : filteredOptions.value.length > 0 ? 0 : -1;
  updatePanelPosition();
  bindGlobalListeners();
  nextTick(() => {
    updatePanelPosition();
    searchInputRef.value?.focus();
    scrollActiveIntoView();
  });
}

function closeDropdown(refocusTrigger = false) {
  if (!isOpen.value) return;
  isOpen.value = false;
  searchQuery.value = "";
  unbindGlobalListeners();
  if (refocusTrigger) {
    nextTick(() => triggerRef.value?.focus());
  }
}

function toggleOpen() {
  if (isOpen.value) {
    closeDropdown();
  } else {
    openDropdown();
  }
}

function selectOption(opt) {
  if (!opt || opt.disabled) return;
  const changed = !isOptionSelected(opt);
  emit("update:modelValue", opt.value);
  if (changed) {
    emit("change", opt.value);
  }
  closeDropdown(true);
}

function clearSearch() {
  searchQuery.value = "";
  nextTick(() => searchInputRef.value?.focus());
}

function moveActive(delta) {
  const list = filteredOptions.value;
  if (!list.length) {
    activeIndex.value = -1;
    return;
  }
  let idx = activeIndex.value;
  for (let i = 0; i < list.length; i++) {
    idx = (idx + delta + list.length) % list.length;
    if (!list[idx].disabled) {
      activeIndex.value = idx;
      scrollActiveIntoView();
      return;
    }
  }
}

function scrollActiveIntoView() {
  nextTick(() => {
    const listEl = listRef.value;
    if (!listEl || activeIndex.value < 0) return;
    const itemEl = listEl.children[activeIndex.value];
    if (itemEl && typeof itemEl.scrollIntoView === "function") {
      itemEl.scrollIntoView({ block: "nearest" });
    }
  });
}

function onTriggerKeydown(e) {
  if (props.disabled) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    if (!isOpen.value) {
      openDropdown();
    }
  } else if (e.key === "Escape" && isOpen.value) {
    e.preventDefault();
    closeDropdown(true);
  }
}

function onSearchKeydown(e) {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    moveActive(1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    moveActive(-1);
  } else if (e.key === "Enter") {
    e.preventDefault();
    const list = filteredOptions.value;
    const target = activeIndex.value >= 0 ? list[activeIndex.value] : list[0];
    if (target) selectOption(target);
  } else if (e.key === "Escape") {
    e.preventDefault();
    closeDropdown(true);
  } else if (e.key === "Tab") {
    closeDropdown(false);
  }
}

function onDocumentMousedown(e) {
  const target = e.target;
  if (rootRef.value?.contains(target) || panelRef.value?.contains(target)) {
    return;
  }
  closeDropdown(false);
}

function onWindowScroll(e) {
  if (panelRef.value && e?.target && panelRef.value.contains(e.target)) {
    return;
  }
  if (isOpen.value) {
    updatePanelPosition();
  }
}

function onWindowResize() {
  if (isOpen.value) {
    updatePanelPosition();
  }
}

function bindGlobalListeners() {
  document.addEventListener("mousedown", onDocumentMousedown, true);
  window.addEventListener("scroll", onWindowScroll, true);
  window.addEventListener("resize", onWindowResize);
}

function unbindGlobalListeners() {
  document.removeEventListener("mousedown", onDocumentMousedown, true);
  window.removeEventListener("scroll", onWindowScroll, true);
  window.removeEventListener("resize", onWindowResize);
}

watch(searchQuery, () => {
  const list = filteredOptions.value;
  activeIndex.value = list.length > 0 ? 0 : -1;
});

watch(
  () => props.disabled,
  (val) => {
    if (val && isOpen.value) closeDropdown(false);
  }
);

onBeforeUnmount(() => {
  unbindGlobalListeners();
});
</script>

<style scoped>
.ss-root {
  position: relative;
  width: 100%;
  min-width: 0;
}

.ss-trigger {
  width: 100%;
  min-height: 40px;
  padding: 8px 12px;
  border-radius: 10px;
  border: 1px solid var(--border, #e5e7eb);
  background: #ffffff;
  color: var(--text, #0f172a);
  font: inherit;
  font-size: 14px;
  line-height: 1.3;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.ss-trigger:hover:not(:disabled) {
  border-color: #cbd5e1;
}

.ss-open .ss-trigger,
.ss-trigger:focus-visible {
  outline: none;
  border-color: var(--accent, #2563eb);
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
}

.ss-trigger:disabled {
  background: #f8fafc;
  color: #94a3b8;
  cursor: not-allowed;
  opacity: 0.75;
}

.ss-value {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ss-placeholder {
  color: #94a3b8;
}

.ss-chevron {
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
  color: #64748b;
  transition: transform 0.18s ease;
}

.ss-chevron-open {
  transform: rotate(180deg);
}

/* Compact variant for table cells (.status-select) */
.ss-size-compact .ss-trigger {
  min-height: 36px;
  height: 38px;
  padding: 6px 10px;
  border-radius: 10px;
  font-size: 13px;
  min-width: 118px;
}

/* Pill variant for inline status (.status-select-inline) */
.ss-size-pill {
  width: auto;
  display: inline-block;
}

.ss-size-pill .ss-trigger {
  width: auto;
  min-height: 30px;
  height: 30px;
  padding: 0 10px;
  border-radius: 99px;
  font-size: 12px;
  font-weight: 800;
  gap: 4px;
  min-width: 105px;
}
</style>

<style>
/* Teleported panel styles (unscoped because rendered in document.body) */
.ss-panel {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  font-family: Inter, system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif;
}

.ss-search-wrap {
  position: relative;
  display: flex;
  align-items: center;
  padding: 8px;
  border-bottom: 1px solid #f1f5f9;
  background: #f8fafc;
}

.ss-search-icon {
  position: absolute;
  left: 16px;
  width: 15px;
  height: 15px;
  color: #94a3b8;
  pointer-events: none;
}

.ss-search-input {
  width: 100% !important;
  height: 34px !important;
  padding: 6px 28px 6px 30px !important;
  border: 1px solid #cbd5e1 !important;
  border-radius: 8px !important;
  background: #ffffff !important;
  color: #0f172a !important;
  font-size: 13px !important;
  outline: none !important;
}

.ss-search-input:focus {
  border-color: #2563eb !important;
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.15) !important;
}

.ss-clear-btn {
  position: absolute;
  right: 12px;
  width: 22px !important;
  height: 22px !important;
  padding: 0 !important;
  border: none !important;
  border-radius: 999px !important;
  background: transparent !important;
  color: #64748b !important;
  font-size: 16px !important;
  line-height: 1 !important;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.ss-clear-btn:hover {
  background: #e2e8f0 !important;
  color: #0f172a !important;
}

.ss-list {
  list-style: none;
  margin: 0;
  padding: 4px;
  max-height: 260px;
  overflow-y: auto;
}

.ss-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 13.5px;
  color: #0f172a;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.1s ease;
}

.ss-option:hover,
.ss-option-active {
  background: #f1f5f9;
}

.ss-option-selected {
  background: #eff6ff !important;
  color: #1d4ed8 !important;
  font-weight: 600;
}

.ss-option-disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ss-option-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ss-check {
  width: 15px;
  height: 15px;
  flex: 0 0 auto;
  color: #2563eb;
}

.ss-empty {
  padding: 14px 12px;
  text-align: center;
  font-size: 13px;
  color: #64748b;
}
</style>
