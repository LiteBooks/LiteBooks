import signal
import time
import traceback

from django.core.management.base import BaseCommand
from django.db import DatabaseError, close_old_connections

from ledger.reminders import record_scheduler_error, run_reminders


class Command(BaseCommand):
    help = "Post credit card payment reminders that have come due. With --loop, keep running and check every --interval seconds."

    def add_arguments(self, parser):
        parser.add_argument("--loop", action="store_true", help="Run until stopped instead of once.")
        parser.add_argument("--interval", type=int, default=60, help="Seconds between checks with --loop (default 60).")

    def handle(self, *args, loop=False, interval=60, **options):
        if not loop:
            self._report(run_reminders())
            return
        stopping = []
        signal.signal(signal.SIGTERM, lambda *_: stopping.append(True))
        self.stdout.write(f"Reminder scheduler started; checking every {interval}s.")
        while not stopping:
            close_old_connections()
            try:
                self._report(run_reminders())
            except DatabaseError as error:
                # Expected briefly while the database starts or migrations run.
                self.stderr.write(f"Reminder scheduler: database unavailable ({error}); retrying.")
            except Exception:  # Keep the loop alive; the UI shows the last error.
                message = traceback.format_exc()
                self.stderr.write(message)
                try:
                    record_scheduler_error(message)
                except DatabaseError:
                    pass
            for _ in range(max(interval, 1)):
                if stopping:
                    break
                time.sleep(1)

    def _report(self, deliveries):
        for delivery in deliveries:
            self.stdout.write(f"Reminder {delivery.status}: {delivery}{' - ' + delivery.error if delivery.error else ''}")
