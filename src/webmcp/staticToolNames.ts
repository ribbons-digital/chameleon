export const STATIC_TOOL_NAMES = [
  'describe_current_state',
  'add_widget',
  'bind_data',
  'add_rows',
  'create_form_tool',
  'update_widget',
  'read_widget_data',
  'get_activity_log',
  'remove_widget',
  'update_rows',
  'delete_rows',
  'set_layout',
  'set_theme',
  'remove_minted_tool',
  'undo',
] as const

export type StaticToolName = (typeof STATIC_TOOL_NAMES)[number]

/** The view tools build and change composed views (spec 6.1). */
export const VIEW_TOOL_NAMES = [
  'compose_view',
  'edit_view',
  'read_view',
  'describe_catalog',
] as const

export type ViewToolName = (typeof VIEW_TOOL_NAMES)[number]

/**
 * The operate tools come from UI SDK's `agentTools` (see src/uisdk/agent.ts).
 * Their names live here, without a UI SDK import, so the header count and
 * the minted-tool reserved list can read them anywhere.
 */
export const OPERATE_TOOL_NAMES = ['snapshot', 'query', 'act'] as const

export type OperateToolName = (typeof OPERATE_TOOL_NAMES)[number]

/** Tools the page registers on every load: the static, view, and operate tools (22). */
export const ALWAYS_REGISTERED_TOOL_COUNT =
  STATIC_TOOL_NAMES.length + VIEW_TOOL_NAMES.length + OPERATE_TOOL_NAMES.length
