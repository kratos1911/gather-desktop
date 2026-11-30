"""Install the reviewed Linux CPU runtime wheels in the image without pip."""
import hashlib
from pathlib import Path, PurePosixPath
import stat
import sysconfig
from zipfile import ZipFile


PINS = {
    "flatbuffers-25.9.23-py2.py3-none-any.whl":
        ("255538574d6cb6d0a79a17ec8bc0d30985913b87513a01cce8bcdb6b4c44d0e2", {"flatbuffers", "flatbuffers-25.9.23.dist-info"}),
    "onnxruntime-1.24.2-cp312-cp312-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl":
        ("09aa6f8d766b4aFC3cfba68dd10be39586b49f9462fbd1386c5d5644239461ca".lower(), {"onnxruntime", "onnxruntime-1.24.2.dist-info"}),
    "protobuf-6.33.5-cp39-abi3-manylinux2014_x86_64.whl":
        ("cbf16ba3350fb7b889fca858fb215967792dc125b35c7976ca4818bee3521cf0", {"google", "protobuf-6.33.5.dist-info"}),
}


def main():
    target = Path(sysconfig.get_path("purelib")).resolve()
    if str(target) != "/usr/local/lib/python3.12/site-packages":
        raise ValueError("unexpected_photo_runtime")
    for name, (digest, roots) in PINS.items():
        wheel = Path("/app/photo-wheels") / name
        if hashlib.sha256(wheel.read_bytes()).hexdigest() != digest:
            raise ValueError("photo_wheel_integrity")
        with ZipFile(wheel) as archive:
            for entry in archive.infolist():
                path = PurePosixPath(entry.filename)
                if (path.is_absolute() or ".." in path.parts or not path.parts
                        or path.parts[0] not in roots or stat.S_ISLNK(entry.external_attr >> 16)):
                    raise ValueError("photo_wheel_path")
            archive.extractall(target)


if __name__ == "__main__":
    main()
