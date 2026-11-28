import { useId } from 'react'

/** Ids that tie a field's label to its input. */
export function useIds() {
  return { inputId: useId(), labelId: useId() }
}
