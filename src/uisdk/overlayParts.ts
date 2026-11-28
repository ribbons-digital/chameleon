import { createToaster } from '@ui-sdk/react/toast'

/*
 * The plain helpers of the view overlays, kept apart from the components
 * so that hot reload works.
 */

/** The site name of a link, such as "example.com". */
export function siteOf(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, '')
  } catch {
    return href
  }
}

/** The toasts that a view's toast node shows after a submit. */
export const viewToaster = createToaster()

/** Shows a view's toast message. */
export function showViewToast(message: string) {
  viewToaster(message, { duration: 5000 })
}

/** A row that the mention box can suggest. */
export type Mentionable = { value: string; label: string }

/** The rows a text mentions: each choice whose "@label" is in it. */
export function mentionsIn(text: string, choices: readonly Mentionable[]): string[] {
  const lower = text.toLowerCase()
  return choices.filter((choice) => lower.includes(`@${choice.label.toLowerCase()}`)).map((choice) => choice.value)
}
