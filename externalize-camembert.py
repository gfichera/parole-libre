import argparse
import hashlib
import json
import mmap
import struct
from pathlib import Path

import numpy as np
import onnx
from onnx import external_data_helper, helper


def tensor_locations(checkpoint):
    direct, transposed = {}, {}
    with checkpoint.open("rb") as source, mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as data:
        header_bytes = struct.unpack_from("<Q", data)[0]
        base = 8 + header_bytes
        header = json.loads(data[8:base])
        for entry in header.values():
            if entry.get("dtype") != "F32":
                continue
            start, end = (base + offset for offset in entry["data_offsets"])
            shape = tuple(entry["shape"])
            raw = data[start:end]
            location = (shape, start, end - start)
            direct[shape, hashlib.sha256(raw).digest()] = location
            if len(shape) == 2:
                matrix = np.frombuffer(raw, dtype="<f4").reshape(shape)
                transposed[shape[::-1], hashlib.sha256(matrix.T.tobytes()).digest()] = location
    return direct, transposed


def externalize(export, checkpoint, destination):
    direct, transposed = tensor_locations(checkpoint)
    model = onnx.load_model(export, load_external_data=False)
    transposes = []
    for tensor in model.graph.initializer:
        key = tuple(tensor.dims), hashlib.sha256(tensor.raw_data).digest()
        name = tensor.name
        if key in direct:
            shape, offset, length = direct[key]
        elif key in transposed:
            shape, offset, length = transposed[key]
            tensor.name = name + ".external"
            del tensor.dims[:]
            tensor.dims.extend(shape)
            transposes.append(helper.make_node("Transpose", [tensor.name], [name], perm=[1, 0]))
        else:
            raise ValueError(f"{name} does not match the original CamemBERTv2 checkpoint")
        external_data_helper.set_external_data(tensor, "camembertv2.safetensors", offset=offset, length=length)
        tensor.ClearField("raw_data")
    for node in reversed(transposes):
        model.graph.node.insert(0, node)
    destination.parent.mkdir(parents=True, exist_ok=True)
    onnx.save_model(model, destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Crée le graphe ONNX qui lit les poids officiels de CamemBERTv2.")
    parser.add_argument("export", type=Path)
    parser.add_argument("checkpoint", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    externalize(args.export, args.checkpoint, args.destination)
