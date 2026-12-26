# Regenerates routes.js (ModoRoutes): reads the user dot and pins from the mock, then routes them in-process.
#   uv run --with playwright python modo/05-feat-walk-and-directions/routes.py     (dev server on :4173)
import pathlib, sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / '_tools'))

if __name__ == '__main__':
    from walk_routes import extract_and_route
    extract_and_route('http://127.0.0.1:4173/modo/mock/index.html',
                      '({ from: ModoData.user.coordinates, to: ModoData.pins.features.map(f => f.geometry.coordinates) })',
                      HERE / 'routes.js', 'ModoRoutes', 'uv run --with playwright python modo/05-feat-walk-and-directions/routes.py')
