import type { Dependent } from '../model/dependents'
import type { Widget } from '../model/types'

/** The confirmation text for deleting a widget that other widgets read (spec 8). */
export function deleteConfirmation(
  widget: Pick<Widget, 'title'>,
  dependents: Dependent[],
): { title: string; description: string } {
  const names = dependents.map((dependent) => `“${dependent.widgetTitle}”`)
  const list =
    names.length <= 2
      ? names.join(' and ')
      : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`
  const verb = dependents.length === 1 ? 'uses' : 'use'
  return {
    title: `Delete “${widget.title}”?`,
    description: `${list} ${verb} its data. After you delete it, ${dependents.length === 1 ? 'that widget shows' : 'those widgets show'} “Source widget was removed.” You can undo this.`,
  }
}
