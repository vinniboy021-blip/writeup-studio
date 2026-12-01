# SPDX-License-Identifier: MIT
"""Run with PYTHONPATH=apps/api python -m workers.run."""
import os
from multiprocessing import Process

from redis import Redis
from rq import Queue, Worker

from app.config import settings


def _start_worker():
    connection = Redis.from_url(settings.redis_url)
    queue = Queue(settings.queue_name, connection=connection)
    Worker([queue], connection=connection).work(with_scheduler=True)


def main():
    concurrency = int(os.environ.get("WORKER_CONCURRENCY", "1"))
    if concurrency <= 1:
        _start_worker()
        return
    workers = [Process(target=_start_worker, daemon=True) for _ in range(concurrency)]
    for w in workers:
        w.start()
    for w in workers:
        w.join()
        if w.exitcode != 0:
            raise RuntimeError(f"Worker {w.pid} encerrou com código {w.exitcode}")


if __name__ == "__main__":
    main()
