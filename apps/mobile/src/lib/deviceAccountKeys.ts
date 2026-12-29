/**
 * What belongs to the account that is signed in but is only on this phone, by its key on the disk. Another account must
 * not find it, whether or not its module was loaded. Never a synced record: removing one could reach the server.
 */
export const deviceAccountKeys = [
  'dayframe-box-drafts-v1', 'dayframe-edit-drafts-v1', 'dayframe-writing-drafts-v1', 'dayframe-routine-drafts-v1',
  'dayframe-filter-renames-v1', 'dayframe-pending-deletes-v1', 'dayframe-task-run-v1', 'dayframe-focus-late-done-v1',
  'dayframe-focus-set-count-v1', 'dayframe-skin-all-ticked-v1', 'dayframe-routine-active-meta-v1', 'dayframe-routine-pending-v1',
];
