import copy
import io
import threading
import unittest
from contextlib import contextmanager, redirect_stdout
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from pathlib import Path
from types import SimpleNamespace


ROOT = Path(__file__).resolve().parents[1]
HELPER = ROOT / "atcinna@H234598" / "scripts" / "atcinna-catalog"


def load_helper():
    loader = SourceFileLoader("atcinna_catalog_queue_lock_test", str(HELPER))
    spec = spec_from_loader(loader.name, loader)
    module = module_from_spec(spec)
    loader.exec_module(module)
    return module


class CoordinatedStoreLock:
    def __init__(self):
        self._condition = threading.Condition()
        self.owner = None
        self.writer_attempted = threading.Event()

    @contextmanager
    def hold(self, _path):
        name = threading.current_thread().name
        with self._condition:
            if name == "writer":
                self.writer_attempted.set()
            while self.owner is not None:
                self._condition.wait()
            self.owner = name
        try:
            yield
        finally:
            with self._condition:
                self.owner = None
                self._condition.notify_all()


class DownloadListResetLockTest(unittest.TestCase):
    def test_reset_read_modify_write_does_not_lose_concurrent_writer(self):
        helper = load_helper()
        lock = CoordinatedStoreLock()
        reset_loaded = threading.Event()
        writer_stored = threading.Event()
        failures = []
        state = {
            "entries": [{
                "url": "https://example.test/existing",
                "status": "queued",
                "placed_back": True,
            }]
        }

        def load_queue():
            snapshot = copy.deepcopy(state["entries"])
            if threading.current_thread().name == "reset":
                reset_loaded.set()
                if not lock.writer_attempted.wait(2):
                    raise AssertionError("concurrent writer never attempted the queue lock")
                if lock.owner != "reset" and not writer_stored.wait(2):
                    raise AssertionError("unlocked writer did not finish before stale reset store")
            return snapshot

        def store_queue(entries):
            state["entries"] = copy.deepcopy(entries)
            if threading.current_thread().name == "writer":
                writer_stored.set()

        helper._queue_path = lambda: Path("/queue-test")
        helper._store_lock = lock.hold
        helper._load_queue = load_queue
        helper._store_queue = store_queue

        def run_reset():
            try:
                with redirect_stdout(io.StringIO()):
                    helper.action_download_list(SimpleNamespace(reset_placed_back=True))
            except BaseException as error:  # surfaced in the main test thread below
                failures.append(error)

        def run_writer():
            try:
                with helper._store_lock(helper._queue_path()):
                    entries = helper._load_queue()
                    entries.append({
                        "url": "https://example.test/concurrent",
                        "status": "queued",
                        "placed_back": False,
                    })
                    helper._store_queue(entries)
            except BaseException as error:  # surfaced in the main test thread below
                failures.append(error)

        reset_thread = threading.Thread(target=run_reset, name="reset")
        writer_thread = threading.Thread(target=run_writer, name="writer")
        reset_thread.start()
        self.assertTrue(reset_loaded.wait(2), "reset did not reach its queue snapshot")
        writer_thread.start()
        reset_thread.join(3)
        writer_thread.join(3)

        self.assertFalse(reset_thread.is_alive(), "reset thread deadlocked")
        self.assertFalse(writer_thread.is_alive(), "writer thread deadlocked")
        self.assertEqual(failures, [])
        self.assertEqual(
            state["entries"],
            [
                {
                    "url": "https://example.test/existing",
                    "status": "queued",
                    "placed_back": False,
                },
                {
                    "url": "https://example.test/concurrent",
                    "status": "queued",
                    "placed_back": False,
                },
            ],
        )


if __name__ == "__main__":
    unittest.main()
