"""Build dictionary-only SPSS templates for the NSMHP browser exporter.

Usage: python scripts/build_spss_templates.py "path to original SAV files"
Requires pyreadstat. The originals are opened for metadata only.
"""
import argparse
import json
import math
import struct
from pathlib import Path

import pyreadstat

ROOT = Path(__file__).resolve().parents[1]
FILES = {
    f"{wave}-{route}": f"{label}_{name}.sav"
    for wave, label in [("t0", "Pre"), ("t1", "Post")]
    for route, name in [
        ("ease", "Ease Data Set"),
        ("mmf_boys", "MM&F Class 6&7 Data Set for Boys"),
        ("mmf_girls", "MM&F Class 6&7 Data Set for Girls"),
    ]
}
# Preserve dictionary metadata, leaving out document records, extended counts,
# and optional file-level attributes and application state.
EXTENSIONS = {3, 4, 7, 10, 11, 13, 14, 19, 20, 21, 22}
APQ_LABELS = ("Never", "Almost never", "Sometimes", "Often", "Always")


def read_exact(source, length):
    value = source.read(length)
    if len(value) != length:
        raise ValueError("Incomplete SPSS dictionary")
    return value


def i32(source):
    return struct.unpack("<i", read_exact(source, 4))[0]


def int_record(*args):
    return struct.pack(f"<{len(args)}i", *args)


def padded(length, alignment):
    return math.ceil(length / alignment) * alignment


def apq_record(entries, indices):
    labels = [(struct.pack("<d", code), label.encode()) for code, label in enumerate(APQ_LABELS, 1)]
    labels.extend((key, text) for key, text in entries if struct.unpack("<d", key)[0] not in range(6))
    values = b"".join(
        key + bytes([len(text)]) + text.ljust(padded(len(text) + 1, 8) - 1, b" ")
        for key, text in labels
    )
    return int_record(3, len(labels)) + values + int_record(4, len(indices), *indices)


def build_template(path):
    _, meta = pyreadstat.read_sav(path, metadataonly=True)
    with path.open("rb") as source:
        header = bytearray(read_exact(source, 176))
        if header[:4] != b"$FL2" or struct.unpack_from("<i", header, 64)[0] != 2 or meta.file_encoding != "UTF-8":
            raise ValueError(f"Unsupported format or encoding in {path.name}")
        slots = struct.unpack_from("<i", header, 68)[0]
        struct.pack_into("<i", header, 72, 0)  # Uncompressed exported cases.
        struct.pack_into("<i", header, 80, 0)  # Public template has zero cases.
        records = []
        variables = []
        slot = 0
        groups = []
        long_names = {}
        while True:
            start = source.tell()
            record_type = i32(source)
            keep = True
            if record_type == 2:
                width, has_label, missing, _, _ = struct.unpack("<5i", read_exact(source, 20))
                name = read_exact(source, 8).decode("ascii").strip()
                if has_label:
                    read_exact(source, padded(i32(source), 4))
                read_exact(source, abs(missing) * 8)
                if width >= 0:
                    variables.append((name, slot, width))
                slot += 1
            elif record_type == 3:
                labels = []
                for _ in range(i32(source)):
                    value = read_exact(source, 8)
                    length = read_exact(source, 1)[0]
                    text = read_exact(source, padded(length + 1, 8) - 1)
                    labels.append((value, text[:length]))
                if i32(source) != 4:
                    raise ValueError("Missing variable index for SPSS value labels")
                indices = tuple(i32(source) for _ in range(i32(source)))
                groups.append((len(records), labels, indices))
            elif record_type == 6:
                read_exact(source, i32(source) * 80)
                keep = False
            elif record_type == 7:
                subtype, size, count = struct.unpack("<3i", read_exact(source, 12))
                payload = read_exact(source, size * count)
                if subtype == 13:
                    long_names = dict(item.split("=", 1) for item in payload.decode("utf-8").split("\t"))
                keep = subtype in EXTENSIONS
            elif record_type == 999:
                read_exact(source, 4)
                records.append(int_record(999, 0))
                break
            else:
                raise ValueError(f"Unsupported dictionary record {record_type}")
            end = source.tell()
            if keep:
                source.seek(start)
                records.append(read_exact(source, end - start))

    if slot != slots:
        raise ValueError(f"Slot count mismatch in {path.name}")

    apq_indices = set()
    fields = []
    offset = 0
    for name in meta.column_names:
        width = meta.variable_storage_width[name] if meta.readstat_variable_types[name] == "string" else 0
        count = math.ceil(width / 252) if width > 255 else 1
        parts = variables[offset:offset + count]
        short_name, start_slot, _ = parts[0]
        if long_names.get(short_name, short_name).lower() != name.lower():
            raise ValueError(f"Unexpected field order for {name} in {path.name}")
        if name.startswith("APQ_"):
            apq_indices.add(start_slot + 1)
        fields.append({
            "name": name, "offset": start_slot * 8, "width": width,
            **({"segments": [[index * 8, size] for _, index, size in parts]} if width else {}),
            **({"date": True} if meta.original_variable_types[name].startswith("DATE") else {}),
        })
        offset += count
    if offset != len(variables):
        raise ValueError(f"Unmapped physical fields in {path.name}")

    modified = set()
    for index, labels, targets in groups:
        matched = apq_indices.intersection(targets)
        if matched:
            if matched != set(targets):
                raise ValueError("APQ shares a label record with another measure")
            records[index] = apq_record(labels, targets)
            modified.update(matched)
    if modified != apq_indices:
        raise ValueError("Missing template value labels for an APQ variable")

    return header + b"".join(records), {"caseSize": slots * 8, "fields": fields}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    args = parser.parse_args()
    templates = {key: build_template(args.source / filename) for key, filename in FILES.items()}
    out = ROOT / "spss-templates"
    out.mkdir(exist_ok=True)
    for key, (dictionary, _) in templates.items():
        (out / f"{key}.sav").write_bytes(dictionary)
    (out / "layout.json").write_text(
        json.dumps({key: layout for key, (_, layout) in templates.items()}, indent=2) + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
