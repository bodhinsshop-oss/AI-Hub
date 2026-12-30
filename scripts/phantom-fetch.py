"""Fetch just the two pinned, public RAGTruth files used for evaluation."""
import hashlib
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

REVISION = "c103204b9ce28d6bbad859304bf30de72b8ed8fe"
ROOT = f"https://raw.githubusercontent.com/ParticleMedia/RAGTruth/{REVISION}/dataset"
DESTINATION = Path(os.getenv("PHANTOM_DATA", ".test-artifacts/phantom"))
FILES = {
    "source_info.jsonl": "0dffc26ea9f3c1c3d7c7e8336b56ef1646e3cec876edffcca3c9c624d12d578b",
    "response.jsonl": "e4c2e4ac24fff676d8984cc61c35d791612fadc58015335d97dd632375e18073",
}


def fetch(name, expected):
    target = DESTINATION / name
    if target.exists():
        if hashlib.sha256(target.read_bytes()).hexdigest() != expected:
            raise ValueError(f"Different data already exists at {target}")
        print("Already verified", name)
        return
    with urlopen(f"{ROOT}/{name}", timeout=120) as response:
        data = response.read(25_000_001)
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"Unexpected RAGTruth snapshot for {name}")
    with NamedTemporaryFile(dir=DESTINATION, delete=False) as file:
        file.write(data)
    Path(file.name).replace(target)
    print("Verified", name)


if __name__ == "__main__":
    DESTINATION.mkdir(parents=True, exist_ok=True)
    for file, sha256 in FILES.items():
        fetch(file, sha256)
