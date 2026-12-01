/**
 * Whether a task deleted in Google's Personal list takes its linked to-do off
 * the wall.
 *
 * Personal is where Dad's to-dos are deleted, so a Dad to-do goes. A to-do
 * reassigned to Mum or Josh keeps its old Personal copy and its link
 * (reassigning isn't deleting), and that copy is Mike's to tidy away, so
 * deleting it changes nothing on the wall. Edits to that copy are ignored the
 * same way, and keeping the link means a restored copy isn't imported again
 * as a new Dad to-do.
 */
export function googleDeletionHides(row: { deletedAt?: number; assignee: string }): boolean {
  return row.deletedAt === undefined && row.assignee === "dad";
}
