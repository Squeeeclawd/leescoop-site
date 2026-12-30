"""Check visible links after Markdown cleanup with the production article parser."""
from pathlib import Path
import json
from urllib.parse import urljoin

from publishing_live import ArticleParser, ORIGIN, url_norm


def verify(root):
    events = json.loads((root / 'data/v1/events.json').read_text())['events']
    promoted = 0
    for event in events:
        parser = ArticleParser()
        parser.feed((root / event['id'] / 'index.html').read_text(encoding='utf-8'))
        links = {url_norm(urljoin(ORIGIN, link)) for link in parser.links}
        for field in ('sourceUrl', 'organizerUrl'):
            expected = event.get(field)
            if expected and url_norm(expected) not in links:
                raise ValueError(f"{event['id']} missing visible {field} in rendered article")
        promoted += event.get('sourceUrl') != event.get('organizerUrl')
    print(f"Verified {len(events)} rendered listings, including {promoted} with separate organizer links.")


if __name__ == '__main__':
    verify(Path(__file__).resolve().parents[1] / 'dist')
