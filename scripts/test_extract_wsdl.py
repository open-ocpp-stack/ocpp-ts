"""Tests of scripts/interop/soap/extract-wsdl.py, without OCA files or network."""

import hashlib
import importlib.util
import io
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
SCRIPT = Path(__file__).resolve().parent / "interop" / "soap" / "extract-wsdl.py"
SPEC = importlib.util.spec_from_file_location("extract_wsdl", SCRIPT)
extract = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(extract)

CSMS = b"<wsdl:definitions name='CentralSystemService'/>"
STATION = b"<wsdl:definitions name='ChargePointService'/>"


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def release(archive=b""):
    return {
        "version": "1.6",
        "archive": {"file": "ocpp-16.zip", "url": "https://example.invalid", "sha256": sha256(archive)},
        "soapServices": {
            "csms": {"path": "doc/soap/OCPP_CentralSystemService_1.6.wsdl", "sha256": sha256(CSMS)},
            "station": {"path": "doc/soap/OCPP_ChargePointService_1.6.wsdl", "sha256": sha256(STATION)},
        },
    }


class ExtractWsdl(unittest.TestCase):
    def test_the_manifest_pins_both_16_wsdls(self):
        names = sorted(
            Path(document["path"]).name for document in extract.release_16()["soapServices"].values()
        )
        self.assertEqual(
            names, ["OCPP_CentralSystemService_1.6.wsdl", "OCPP_ChargePointService_1.6.wsdl"]
        )

    def test_loose_copies_are_read_when_their_digests_match(self):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "OCPP_CentralSystemService_1.6.wsdl").write_bytes(CSMS)
            Path(directory, "OCPP_ChargePointService_1.6.wsdl").write_bytes(STATION)
            found = extract.wsdls(release(), None, Path(directory))
        self.assertEqual(
            found,
            {"OCPP_CentralSystemService_1.6.wsdl": CSMS, "OCPP_ChargePointService_1.6.wsdl": STATION},
        )

    def test_a_loose_copy_with_another_digest_is_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "OCPP_CentralSystemService_1.6.wsdl").write_bytes(CSMS)
            Path(directory, "OCPP_ChargePointService_1.6.wsdl").write_bytes(STATION + b" ")
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                extract.wsdls(release(), None, Path(directory))

    def test_the_archive_members_are_read_by_their_pinned_paths(self):
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w") as archive:
            archive.writestr("doc/soap/OCPP_CentralSystemService_1.6.wsdl", CSMS)
            archive.writestr("doc/soap/OCPP_ChargePointService_1.6.wsdl", STATION)
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "ocpp-16.zip").write_bytes(data.getvalue())
            found = extract.wsdls(release(data.getvalue()), Path(directory), None)
        self.assertEqual(sorted(found), sorted(["OCPP_CentralSystemService_1.6.wsdl", "OCPP_ChargePointService_1.6.wsdl"]))

    def test_nothing_is_written_when_a_digest_differs(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory, "in")
            source.mkdir()
            (source / "OCPP_CentralSystemService_1.6.wsdl").write_bytes(CSMS)
            (source / "OCPP_ChargePointService_1.6.wsdl").write_bytes(STATION)
            out = Path(directory, "out")
            argv = ["extract-wsdl.py", str(out), "--wsdl-dir", str(source)]
            with mock.patch.object(sys, "argv", argv), mock.patch.object(
                extract, "release_16", return_value=release()
            ):
                self.assertEqual(extract.main(), 0)
            self.assertEqual((out / "OCPP_ChargePointService_1.6.wsdl").read_bytes(), STATION)
            (source / "OCPP_ChargePointService_1.6.wsdl").write_bytes(b"other")
            refused = Path(directory, "refused")
            argv = ["extract-wsdl.py", str(refused), "--wsdl-dir", str(source)]
            with mock.patch.object(sys, "argv", argv), mock.patch.object(
                extract, "release_16", return_value=release()
            ), mock.patch("sys.stderr", io.StringIO()):
                self.assertEqual(extract.main(), 1)
            self.assertFalse(refused.exists())


if __name__ == "__main__":
    unittest.main()
