import unittest
import publishing_workflow as w

class SourceRegistration(unittest.TestCase):
    def test_library_tenant(self):
        cfg=w.load_json(w.ROOT/'docs/workflow/sources.json')
        def source(host):
            return w.source_entry(dict(sourceId='library',sourceUrl='https://'+host+'/events/list'),cfg)
        self.assertEqual(source('leelibrary.librarymarket.com')['id'],'library')
        for host in ('unlisted.librarymarket.com','librarymarket.com','other.leelibrary.librarymarket.com'):
            with self.assertRaises(ValueError):
                source(host)
