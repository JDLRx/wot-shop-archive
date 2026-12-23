# Sale alerts

For duplicate or missing mail, compare `dispatchSaleNotifications` with `dispatchPendingSaleNotifications` in `src/lib/notifications.ts`. Inspect `notificationLogs` in `src/db/schema.ts` for the sale and subscription key. A claim can exist before SMTP accepts a message.

Trace manual intent from `src/app/api/admin/sales/route.ts` through the next scheduled scan. Check that opting out of delivery survives a retry. For timing, inspect `getSaleWindowState` in `src/lib/normalize.ts`.

Test with a fixed clock and mocked SMTP. Include one successful recipient, one failure and a rerun with no new articles. Check concurrent claims and interruption separately. Route tests alone cannot establish delivery guarantees.
