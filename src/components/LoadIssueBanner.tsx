import { Banner } from '@astryxdesign/core/Banner'
import { Button } from '@astryxdesign/core/Button'
import type { StyleXStyles } from '@stylexjs/stylex'
import { dismissLoadIssue, useLoadIssue } from '../store/persistStorage'

/**
 * Shown when the saved board could not be opened (spec 4.6). The old board
 * stays in this browser under a backup key, and the page starts empty.
 */
export function LoadIssueBanner({ xstyle }: { xstyle?: StyleXStyles }) {
  const loadIssue = useLoadIssue()
  if (!loadIssue) return null
  return (
    <Banner
      status="error"
      container="card"
      title="Your saved board could not be opened"
      description={
        loadIssue.backedUp
          ? 'Chameleon kept your old board safely in this browser and started this empty board. Please report it at github.com/ribbons-digital/chameleon/issues and say that the old board was kept.'
          : 'Chameleon could not keep a copy because this browser is out of storage, so it started this empty board. Please report it at github.com/ribbons-digital/chameleon/issues.'
      }
      endContent={
        <Button
          label="Start on the empty board"
          variant="secondary"
          size="sm"
          onClick={dismissLoadIssue}
        />
      }
      xstyle={xstyle}
    />
  )
}
