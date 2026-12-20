import unittest
from pathlib import Path
from unittest.mock import patch

from services.worker.photo_visuals import VOCABULARY, visual_result


class PhotoVisualTests(unittest.TestCase):
    def test_florence_can_defer_loading_until_the_first_photo(self):
        from services.worker.florence_caption import FlorencePhotoCaptioner

        with patch.object(Path, 'is_file', return_value=True), \
             patch.object(FlorencePhotoCaptioner, '_ensure_loaded') as load:
            captioner = FlorencePhotoCaptioner(Path('synthetic'), lazy=True)
        load.assert_not_called()
        self.assertFalse(captioner._loaded)

    @staticmethod
    def labels(**scores):
        return visual_result(
            [scores.get(label, 0.) for label in VOCABULARY],
            {"thumbnail_base64": ""},
        )["labels"]

    def test_pair_label_can_use_the_lower_cutoff_when_it_leads(self):
        self.assertEqual(self.labels(**{"two people": .00047, "people": .00021}), ["two people"])
        self.assertEqual(self.labels(**{"two people": .00047, "person": .00043}), [])
        self.assertEqual(self.labels(**{"two people": .0003}), [])

    def test_object_confidence_still_uses_the_original_cutoff(self):
        self.assertEqual(self.labels(**{"two people": .0047, "red car": .4}), ["red car"])
        self.assertEqual(self.labels(dog=.01), [])
