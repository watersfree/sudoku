from __future__ import annotations

import argparse
import os
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Import the human-calibrated Sudoku bank into app shards"
    )
    parser.add_argument(
        "--source",
        type=Path,
        default=Path(os.environ["SUDOKU_BANK_DIR"]) if os.environ.get("SUDOKU_BANK_DIR") else None,
        help="directory containing 0_star.txt through 5_star.txt and manifest.json (or set SUDOKU_BANK_DIR)",
    )
    args = parser.parse_args()
    if args.source is None:
        parser.error("Missing --source <dir> (or set SUDOKU_BANK_DIR).")
    source = args.source.resolve()
    if not source.is_dir():
        raise FileNotFoundError(f"puzzle bank not found: {source}")

    required_files = [source / f"{stars}_star.txt" for stars in range(6)]
    missing = [path.name for path in required_files if not path.is_file()]
    if missing:
        raise FileNotFoundError(
            f"puzzle bank is incomplete; missing: {', '.join(missing)}"
        )

    subprocess.run(
        ["node", "scripts/import_curated_bank.js", "--source", str(source)],
        cwd=ROOT,
        check=True,
    )


if __name__ == "__main__":
    main()
