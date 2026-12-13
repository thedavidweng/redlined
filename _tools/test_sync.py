from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from sync import numbering_errors


class NumberingTests(unittest.TestCase):
    def check(self, table, folders):
        with TemporaryDirectory() as directory:
            product = Path(directory) / 'product'
            product.mkdir()
            (product / 'README.md').write_text(table)
            return numbering_errors(product, [{'folder': folder, 'n': n} for n, folder in enumerate(folders, 1)])

    def test_listed_and_unlisted_redlines(self):
        errors = self.check('| 1 | [`01-fix-test`](01-fix-test/) |\n', ['01-fix-test', '02-ux-next'])
        self.assertEqual(errors, [])

    def test_reordered_folder_prefix_does_not_match_generated_position(self):
        errors = self.check('', ['02-ux-next', '01-fix-test'])
        self.assertEqual(len(errors), 2)
        self.assertIn('posting position 01', errors[0])

    def test_table_number_can_drift_without_changing_generated_list(self):
        errors = self.check('| 9 | [`01-fix-test`](01-fix-test/) |\n', ['01-fix-test'])
        self.assertEqual(len(errors), 1)
        self.assertIn("needs number 1, got '9'", errors[0])

    def test_deleted_folder_does_not_block_sync(self):
        errors = self.check('| 1 | [`01-fix-removed`](01-fix-removed/) |\n', [])
        self.assertEqual(errors, [])

    def test_rows_can_be_supplied_without_rereading_readme(self):
        with TemporaryDirectory() as directory:
            product = Path(directory) / 'product'
            product.mkdir()
            errors = numbering_errors(product, [{'folder': '01-fix-test', 'n': 1}], rows=[('1', '01-fix-test')])
            self.assertEqual(errors, [])


if __name__ == '__main__':
    unittest.main()
