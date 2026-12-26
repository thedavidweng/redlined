# Regenerates routes.js (EvoRoutes): reads the user dot and cars from the mock, then routes them in-process.
#   uv run --with playwright python evo/01-feat-walk-route/routes.py     (dev server on :4173)
import pathlib, sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / '_tools'))

if __name__ == '__main__':
    from walk_routes import extract_and_route
    extract_and_route('http://127.0.0.1:4173/evo/mock/index.html',
                      '({ from: EvoData.user.coordinates, to: EvoData.vehicles.features.map(f => f.geometry.coordinates) })',
                      HERE / 'routes.js', 'EvoRoutes', 'uv run --with playwright python evo/01-feat-walk-route/routes.py')
