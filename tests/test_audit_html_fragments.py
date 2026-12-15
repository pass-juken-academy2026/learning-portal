import re
import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from audit_html_fragments import audit

class FragmentAuditTests(unittest.TestCase):
    def test_all_audit_matrices_use_the_same_current_repositories(self):
        root = Path(__file__).resolve().parents[1]
        cross_workflow = (root / ".github/workflows/cross-repo-fragment-audit.yml").read_text(encoding="utf-8")
        free_workflow = (root / ".github/workflows/free-api-less-audit.yml").read_text(encoding="utf-8")
        automation = (root / "scripts/automation-audit.py").read_text(encoding="utf-8")

        cross_block = re.search(r"repository:\\n([\\s\\S]*?)\\n    steps:", cross_workflow)
        free_block = re.search(r"repository:\\n([\\s\\S]*?)\\n    steps:", free_workflow)
        scheduled_block = re.search(r"REPOS = \\[([\\s\\S]*?)\\n\\]", automation)
        self.assertIsNotNone(cross_block)
        self.assertIsNotNone(free_block)
        self.assertIsNotNone(scheduled_block)

        cross_repos = re.findall(r"- (pass-juken-academy2026/[a-z0-9-]+)", cross_block.group(1))
        free_repos = re.findall(r"- (pass-juken-academy2026/[a-z0-9-]+)", free_block.group(1))
        scheduled_repos = re.findall(r'"(pass-juken-academy2026/[a-z0-9-]+)"', scheduled_block.group(1))

        self.assertEqual(len(cross_repos), 11)
        self.assertEqual(len(free_repos), 11)
        self.assertEqual(len(scheduled_repos), 11)
        self.assertEqual(set(cross_repos), set(free_repos))
        self.assertEqual(set(cross_repos), set(scheduled_repos))
        self.assertIn("pass-juken-academy2026/junior-math", cross_repos)
        self.assertIn("pass-juken-academy2026/junior-and-highschool-english", cross_repos)
        self.assertNotIn("pass-juken-academy2026/math-juken-saitama", cross_repos)
        self.assertNotIn("pass-juken-academy2026/english-study", cross_repos)

    def test_same_page_fragment_passes(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "index.html").write_text('<a href="#section">go</a><h2 id="section">Hi</h2>', encoding="utf-8")
            self.assertEqual(audit(root), [])
    def test_cross_page_fragment_passes(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "index.html").write_text('<a href="other.html#part">go</a>', encoding="utf-8")
            (root / "other.html").write_text('<div id="part">ok</div>', encoding="utf-8")
            self.assertEqual(audit(root), [])
    def test_missing_fragment_fails(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "index.html").write_text('<a href="#missing">go</a>', encoding="utf-8")
            self.assertTrue(any("missing #missing" in e for e in audit(root)))
    def test_missing_target_file_fails(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "index.html").write_text('<a href="absent.html#part">go</a>', encoding="utf-8")
            self.assertTrue(any("missing fragment target file" in e for e in audit(root)))
    def test_external_and_root_relative_links_are_skipped(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "index.html").write_text('<a href="https://example.com/#x">external</a><a href="/site/index.html#x">root</a>', encoding="utf-8")
            self.assertEqual(audit(root), [])
if __name__ == "__main__":
    unittest.main()
