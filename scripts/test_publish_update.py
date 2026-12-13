"""不访问外网、不读取发布凭证的分发回归测试。"""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import tomllib
import unittest
from unittest.mock import patch
import urllib.error

spec = importlib.util.spec_from_file_location("publish_update", Path(__file__).with_name("publish-update.py"))
publisher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publisher)


class PublishUpdateTests(unittest.TestCase):
    version = "0.1.15"
    notes = "- 同步斯柯克卡池"

    def setUp(self):
        # 只允许测试显式模拟的渠道调用，防止分发逻辑意外访问外网。
        self.enterContext(patch("urllib.request.urlopen", side_effect=AssertionError("未模拟的网络请求")))

    def manifest(self, version=None):
        return {"version": version or self.version, "notes": "", "platforms": {
            "windows-x86_64": {"url": f"https://old.example/hoyo-auth_{version or self.version}_x64-setup.exe", "signature": "signed-installer"},
        }}

    def fixture(self, directory, *, android=True, notes=None):
        (directory / "latest.json").write_text(json.dumps(self.manifest()), encoding="utf-8")
        (directory / "notes.md").write_text(self.notes if notes is None else notes, encoding="utf-8")
        (directory / f"hoyo-auth_{self.version}_x64-setup.exe").write_bytes(b"installer")
        if android:
            (directory / f"hoyo-auth_{self.version}_android-arm64.apk").write_bytes(b"apk")

    def test_channels_keep_signatures_and_use_independent_downloads(self):
        original = self.manifest()
        domestic, backup, notice = publisher.metadata(self.version, original, self.notes, True)
        self.assertEqual(original["notes"], "")
        for manifest, host in [(domestic, "cnb.cool"), (backup, "github.com")]:
            self.assertEqual(manifest["notes"], self.notes)
            self.assertIn(host, manifest["platforms"]["windows-x86_64"]["url"])
            self.assertEqual(manifest["platforms"]["windows-x86_64"]["signature"], "signed-installer")
        self.assertEqual(notice["gray"], 0)
        self.assertIn("cnb.cool", notice["android"]["url"])
        self.assertIn("github.com", publisher.github_notice(notice)["android"]["url"])
        self.assertNotIn("android", publisher.metadata(self.version, original, self.notes)[2])

    def test_rebranded_installers_keep_their_names_and_signatures_across_channels(self):
        manifest = self.manifest()
        name = f"霜舞工具箱_{self.version}_x64-setup.exe"
        manifest["platforms"]["windows-x86_64"]["url"] = "https://example.com/" + publisher.urllib.parse.quote(name)
        domestic, backup, notice = publisher.metadata(self.version, manifest, self.notes, f"FrostDance_{self.version}_android-arm64.apk")
        for source in [domestic, backup]:
            self.assertEqual(publisher.installer_name(source), name)
            self.assertEqual(source["platforms"]["windows-x86_64"]["signature"], "signed-installer")
        self.assertTrue(publisher.github_notice(notice)["android"]["url"].endswith(f"/FrostDance_{self.version}_android-arm64.apk"))

    def test_automatic_release_starts_at_full_rollout_on_cnb_and_github(self):
        snapshots = []
        def upload(release_id, tag, file):
            if Path(file).name == "notice.json":
                snapshots.append(("cnb", json.loads(Path(file).read_text(encoding="utf-8"))))
        def github(*args):
            if args[:2] == ("release", "upload"):
                notice = next(Path(arg) for arg in args if str(arg).endswith("notice.json"))
                snapshots.append(("github", json.loads(notice.read_text(encoding="utf-8"))))
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            self.fixture(directory)
            with patch.object(publisher, "check_target"), patch.object(publisher.cnb, "create_or_get_release", return_value="id"), \
                 patch.object(publisher.cnb, "upload_asset", side_effect=upload), patch.object(publisher, "github", side_effect=github), \
                 patch.object(publisher, "verify_assets"), patch.object(publisher.cnb, "api"):
                publisher.publish_release(self.version, directory, gray=10)
        self.assertCountEqual([channel for channel, _ in snapshots], ["cnb", "github"])
        self.assertTrue(all(notice["gray"] == 10 for _, notice in snapshots))
        for gray in [-1, 11]:
            with self.assertRaises(ValueError):
                publisher.metadata(self.version, self.manifest(), self.notes, gray=gray)

    def test_version_day_workflow_passes_full_rollout_to_reusable_release(self):
        root = Path(__file__).resolve().parents[1]
        caller = (root / ".github/workflows/version-release.yml").read_text(encoding="utf-8")
        callee = (root / ".github/workflows/release.yml").read_text(encoding="utf-8")
        self.assertRegex(caller, r"(?s)uses: \./\.github/workflows/release\.yml.*?with:.*?initial_gray: 10")
        self.assertIn("inputs.initial_gray || 0", callee)
        self.assertIn('--gray "$INITIAL_GRAY"', callee)

    def test_distribution_workflows_do_not_request_cloud_identity_tokens(self):
        workflows = Path(__file__).resolve().parents[1] / ".github/workflows"
        for name in ["release", "version-release", "update-gray", "publish-release-notes"]:
            with self.subTest(workflow=name):
                workflow = (workflows / f"{name}.yml").read_text(encoding="utf-8")
                self.assertNotRegex(workflow, r"id-token:\s*write|permissions:\s*write-all")
                self.assertIn("contents: write", workflow)

    def test_signature_verifier_matches_the_desktop_updater(self):
        root = Path(__file__).resolve().parents[1]

        def verifier_packages(directory):
            with (root / directory / "Cargo.lock").open("rb") as stream:
                packages = tomllib.load(stream)["package"]
            return [p for p in packages if p["name"] == "minisign-verify"]

        desktop = verifier_packages("src-tauri")
        self.assertEqual(len(desktop), 1)
        self.assertEqual(verifier_packages("scripts/verify-updater"), desktop)

    def test_tauri_v1_api_asset_urls_resolve_the_real_installer_name_once(self):
        manifest = self.manifest()
        url = f"https://api.github.com/repos/{publisher.GITHUB_REPO}/releases/assets/12345"
        manifest["platforms"]["windows-x86_64"]["url"] = url
        manifest["platforms"]["windows-x86_64-nsis"] = copy.deepcopy(manifest["platforms"]["windows-x86_64"])
        expected = f"FrostDance_{self.version}_x64-setup.exe"
        with patch.object(publisher.subprocess, "check_output", return_value=json.dumps({"name": expected})) as query:
            self.assertEqual(publisher.installer_name(manifest), expected)
        query.assert_called_once_with(["gh", "api", f"repos/{publisher.GITHUB_REPO}/releases/assets/12345"], text=True)

    def test_unrelated_api_urls_do_not_receive_a_credentialed_lookup(self):
        manifest = self.manifest()
        manifest["platforms"]["windows-x86_64"]["url"] = "https://api.example.com/releases/assets/12345"
        with patch.object(publisher.subprocess, "check_output") as query:
            with self.assertRaises(ValueError):
                publisher.installer_name(manifest)
        query.assert_not_called()

    def test_rebranded_release_uploads_the_manifest_named_installer(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            self.fixture(directory, android=False)
            branded = f"霜舞工具箱_{self.version}_x64-setup.exe"
            (directory / f"hoyo-auth_{self.version}_x64-setup.exe").rename(directory / branded)
            manifest = self.manifest()
            manifest["platforms"]["windows-x86_64"]["url"] = "https://example.com/" + publisher.urllib.parse.quote(branded)
            (directory / "latest.json").write_text(json.dumps(manifest), encoding="utf-8")
            apk = directory / f"FrostDance_{self.version}_android-arm64.apk"
            apk.write_bytes(b"apk")
            with patch.object(publisher, "check_target"), patch.object(publisher.cnb, "create_or_get_release", return_value="id"), \
                 patch.object(publisher.cnb, "upload_asset") as upload, patch.object(publisher, "github"), \
                 patch.object(publisher, "verify_assets"), patch.object(publisher.cnb, "api"):
                publisher.publish_release(self.version, directory)
                self.assertEqual(Path(upload.call_args_list[0].args[2]).name, branded)
                self.assertEqual(Path(upload.call_args_list[1].args[2]).name, apk.name)

    def test_empty_notes_bad_version_and_unsigned_manifest_are_rejected(self):
        unsigned = self.manifest()
        del unsigned["platforms"]["windows-x86_64"]["signature"]
        for manifest, notes in [(self.manifest(), " \n\t"), (self.manifest("0.1.14"), self.notes), (unsigned, self.notes)]:
            with self.assertRaises(ValueError):
                publisher.metadata(self.version, manifest, notes)
        with self.assertRaises(ValueError):
            publisher.version_tuple("../latest")

    def test_latest_is_promoted_only_after_github_and_public_verification(self):
        events = []
        def api(method, path, data=None):
            events.append(("api", copy.deepcopy(data)))
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            self.fixture(directory)
            with patch.object(publisher, "check_target"), \
                 patch.object(publisher.cnb, "create_or_get_release", return_value="release-id"), \
                 patch.object(publisher.cnb, "upload_asset", side_effect=lambda *args: events.append(("upload", Path(args[2]).name))), \
                 patch.object(publisher.cnb, "api", side_effect=api), \
                 patch.object(publisher, "github", side_effect=lambda *args: events.append(("github", args))), \
                 patch.object(publisher, "verify_assets", side_effect=lambda *args: events.append(("verify", None))):
                publisher.publish_release(self.version, directory)
        self.assertEqual(events[-1], ("api", {"make_latest": "true"}))
        self.assertEqual([e[1][:2] for e in events if e[0] == "github"], [("release", "upload"), ("release", "edit")])
        self.assertEqual(events[-2], ("verify", None))
        self.assertTrue({"latest.json", "notice.json", "notes.md"}.issubset({e[1] for e in events if e[0] == "upload"}))

    def test_failed_github_backup_never_promotes_cnb_latest(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            self.fixture(directory)
            with patch.object(publisher, "check_target"), patch.object(publisher.cnb, "create_or_get_release", return_value="id"), \
                 patch.object(publisher.cnb, "upload_asset"), patch.object(publisher, "github", side_effect=RuntimeError("GitHub failure")), \
                 patch.object(publisher.cnb, "api") as api:
                with self.assertRaises(RuntimeError):
                    publisher.publish_release(self.version, directory)
                api.assert_not_called()

    def test_gray_retains_android_and_rejects_other_version(self):
        original = {"version": self.version, "gray": 0, "android": {"url": "https://cnb.cool/app.apk"}}
        snapshots = {}
        def upload(release_id, tag, file):
            snapshots["cnb"] = json.loads(Path(file).read_text(encoding="utf-8"))
        def github(command, action, tag, file, flag):
            snapshots["github"] = json.loads(Path(file).read_text(encoding="utf-8"))
        with patch.object(publisher, "check_target", return_value={"id": "id"}), \
             patch.object(publisher, "read_json", return_value=copy.deepcopy(original)) as read, \
             patch.object(publisher.cnb, "upload_asset", side_effect=upload), patch.object(publisher, "github", side_effect=github), \
             patch.object(publisher, "verify_assets"):
            publisher.update_gray(self.version, 10)
        read.assert_called_once_with(publisher.cnb.asset_url(f"v{self.version}", "notice.json"))
        self.assertEqual(snapshots["cnb"], {**original, "gray": 10})
        self.assertEqual(snapshots["github"], {
            "version": self.version, "gray": 10,
            "android": {"url": f"https://github.com/{publisher.GITHUB_REPO}/releases/download/v{self.version}/app.apk"},
        })
        with patch.object(publisher, "latest_release", return_value={"tag_name": "v0.1.16"}):
            with self.assertRaises(ValueError):
                publisher.check_target(self.version, exact=True)
            with self.assertRaises(ValueError):
                publisher.check_target(self.version)

    def test_gray_stops_before_writing_if_cnb_notice_is_missing(self):
        missing = urllib.error.HTTPError("https://cnb.cool/notice.json", 404, "missing", {}, None)
        with patch.object(publisher, "check_target", return_value={"id": "id"}), \
             patch.object(publisher, "read_json", side_effect=missing) as read, \
             patch.object(publisher.cnb, "upload_asset") as upload, patch.object(publisher, "github") as github:
            with self.assertRaises(urllib.error.HTTPError):
                publisher.update_gray(self.version, 0)
        read.assert_called_once_with(publisher.cnb.asset_url(f"v{self.version}", "notice.json"))
        upload.assert_not_called()
        github.assert_not_called()

    def test_gray_only_overwrites_notice_in_existing_release_without_touching_latest(self):
        notice = {"version": self.version, "gray": 3, "android": {"url": "https://cnb.cool/app.apk"}}
        with patch.object(publisher, "check_target", return_value={"id": "existing-release-id"}) as target, \
             patch.object(publisher, "read_json", return_value=notice), \
             patch.object(publisher.cnb, "create_or_get_release") as create, \
             patch.object(publisher.cnb, "api") as api, \
             patch.object(publisher.cnb, "upload_asset") as upload, \
             patch.object(publisher, "github"), patch.object(publisher, "verify_assets"):
            publisher.update_gray(self.version, 10)
        target.assert_called_once_with(self.version, exact=True)
        create.assert_not_called()
        api.assert_not_called()  # 无 PATCH make_latest / POST 创建 Release。
        upload.assert_called_once()
        self.assertEqual(upload.call_args.args[:2], ("existing-release-id", f"v{self.version}"))
        self.assertEqual(Path(upload.call_args.args[2]).name, "notice.json")

    def test_historical_notes_do_not_replace_live_latest(self):
        def github(*args):
            if args[:2] == ("release", "download"):
                directory = Path(args[args.index("--dir") + 1])
                (directory / "latest.json").write_text(json.dumps(self.manifest()), encoding="utf-8")
        with tempfile.TemporaryDirectory() as temp:
            notes_file = Path(temp) / "notes.md"
            notes_file.write_text(self.notes, encoding="utf-8")
            with patch.object(publisher.cnb, "find_release_id", return_value="id"), \
                 patch.object(publisher, "github", side_effect=github) as gh, patch.object(publisher.cnb, "upload_asset") as upload, \
                 patch.object(publisher.cnb, "api") as api, patch.object(publisher, "verify_assets"):
                publisher.publish_notes(self.version, notes_file)
            tag = f"v{self.version}"
            self.assertCountEqual([(call.args[0], call.args[1], Path(call.args[2]).name) for call in upload.call_args_list], [
                ("id", tag, "notes.md"), ("id", tag, "latest.json"),
            ])
            api.assert_called_once_with("PATCH", f"/{publisher.cnb.REPO}/-/releases/id", {"body": self.notes})
            self.assertEqual([call.args[:3] for call in gh.call_args_list], [
                ("release", "download", tag), ("release", "upload", tag), ("release", "edit", tag),
            ])

    def test_existing_cnb_release_body_is_updated_without_changing_latest(self):
        with patch.object(publisher.cnb, "find_release_id", return_value="id"), patch.object(publisher.cnb, "api") as api:
            publisher.cnb.create_or_get_release("v0.1.11", "title", self.notes)
        self.assertEqual(api.call_args.args[2], {"name": "title", "body": self.notes})

    def test_new_cnb_release_is_staged_without_moving_latest(self):
        with patch.object(publisher.cnb, "find_release_id", return_value=""), patch.object(publisher.cnb, "api", return_value={"id": "new"}) as api:
            self.assertEqual(publisher.cnb.create_or_get_release("v0.1.15", "title", self.notes), "new")
        self.assertTrue(api.call_args.args[2]["draft"])
        self.assertEqual(api.call_args.args[2]["make_latest"], "false")

    def test_desktop_checks_cnb_then_github_only(self):
        root = Path(__file__).resolve().parents[1]
        config = json.loads((root / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
        self.assertEqual(config["plugins"]["updater"]["endpoints"], [
            "https://cnb.cool/openhoyo/openhoyo-release/-/releases/latest/download/latest.json",
            "https://github.com/icimence/OpenHoyo/releases/latest/download/latest.json",
        ])

    def test_public_verification_failure_never_promotes_latest(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            self.fixture(directory)
            with patch.object(publisher, "check_target"), patch.object(publisher.cnb, "create_or_get_release", return_value="id"), \
                 patch.object(publisher.cnb, "upload_asset"), patch.object(publisher, "github"), \
                 patch.object(publisher, "verify_assets", side_effect=ValueError("not public")), \
                 patch.object(publisher.cnb, "api") as api:
                with self.assertRaises(ValueError):
                    publisher.publish_release(self.version, directory)
                self.assertFalse(any(call.args[2].get("make_latest") == "true" for call in api.call_args_list))


if __name__ == "__main__":
    unittest.main()
