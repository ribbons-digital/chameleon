# Chameleon

Chameleon is a near-blank web page that an agent and a human build into working software together.
Both edit the same board, and every change is recorded in one shared history.

## Board and widgets

**Board**:
The single page that the agent and the human build together, with its title, theme, and widgets.
_Avoid_: Canvas, workspace, dashboard (a dashboard is something a board can contain)

**Widget**:
One self-contained unit placed on the board grid, with a title, a position, and its own content.
_Avoid_: Card, panel, block

**Built-in widget type**:
One of the six fixed widget kinds: table, kanban, checklist, chart, note, and form.
_Avoid_: Widget grammar (that names the old closed set), preset

**Composed view**:
A widget whose content is a tree of view nodes that the agent described, instead of a built-in widget type.
_Avoid_: Custom widget, generated UI, free-form widget

**View node**:
One element in a composed view's tree, such as a stack, a tab, a field, a list, or a calendar.
_Avoid_: Component (reserved for code), element

**Data node**:
A view node that shows rows, such as a list, a tree, a calendar, or a stat.
It shows the view's own dataset, or, with a source, another widget's dataset, read-only.
_Avoid_: Display component, data widget

**Catalog**:
The approved set of view node kinds that a composed view may contain.
Nothing outside the catalog can appear on the board.
_Avoid_: Registry, component library

**Screen state**:
Temporary display choices inside a widget, such as the open tab, the calendar month shown, or the current step.
It is never logged, undone, or saved.
_Avoid_: UI state, view state

**Draft**:
Input that a person or agent has entered but not yet submitted, so it is not yet a row.
_Avoid_: Pending row, partial submission

## Data

**Dataset**:
The fields and rows that belong to one widget.
Another widget may read a dataset but never change it.
_Avoid_: Table (that is a built-in widget type), collection

**Field**:
One named, typed attribute in a dataset, identified by its key.
_Avoid_: Column, property

**Row**:
One record in a dataset.
_Avoid_: Record, entry, item

**Reference**:
A field value that points to one row, in the same dataset or another one, such as a tree item's parent.
_Avoid_: Link, relation, foreign key

**Dependent**:
A widget or view node that uses a field or dataset owned by another widget, such as a chart reading a form's rows.
A change that would break a dependent is refused.
_Avoid_: Consumer, subscriber

## Tools and history

**Static tool**:
One of the tools that the app registers every time it loads, such as `add_widget` or `undo`.
_Avoid_: Built-in tool, core tool

**Minted tool**:
A tool that the agent creates from a form, which adds one row to that form's dataset each time it is called.
_Avoid_: Dynamic tool, custom tool, generated tool

**Operate tools**:
The three tools, `snapshot`, `query`, and `act`, that let an agent see and use the controls already on the page.
_Avoid_: Low-level tools, UI SDK tools, browser tools

**Control**:
An interactive part of the page that the operate tools can see and act on, such as a checkbox or a date picker.
_Avoid_: Element, widget (a widget can hold many controls)

**Actor**:
Who made a change: the human or the agent.
_Avoid_: Source, author, user

**Command log**:
The ordered record of every change to a board, by either actor.
People see it as the activity log, and undo works from it.
_Avoid_: History, audit trail, event log
