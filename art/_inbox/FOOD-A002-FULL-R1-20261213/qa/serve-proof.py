from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from pathlib import Path
import os
root=Path(__file__).parent.parent
vendor=Path(os.getenv('PHASER_DIST','node_modules/phaser/dist/phaser.min.js'))
class Handler(SimpleHTTPRequestHandler):
    def translate_path(self,path):
        if path.split('?')[0]=='/vendor/phaser.min.js':return str(vendor)
        return super().translate_path(path)
os.chdir(root)
ThreadingHTTPServer(('127.0.0.1',3108),Handler).serve_forever()
