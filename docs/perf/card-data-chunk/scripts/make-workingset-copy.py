# Recreates the scratch copy that workingset.ts reads: app/ of the build under test, with the two FC27 lookup tables
# wrapped in a Proxy that records every key read. Usage: python3 -I make-workingset-copy.py <app-dir-copy>
import sys
app = sys.argv[1]
for f, name in [('fc27-positions.ts', 'FC27_POSITION_BY_SOURCE_ID'), ('fc27-ratings.ts', 'FC27_RATING_BY_SOURCE_ID')]:
    p = f'{app}/{f}'; s = open(p).read()
    s = s.replace(f'export const {name}:', f'const __RAW_{name}:', 1)
    s += (f'\nexport const {name} = new Proxy(__RAW_{name}, {{ get(t, k) {{ if (typeof k === "string") ((globalThis as any).__used ??= {{}})["{name}"] = ((globalThis as any).__used["{name}"] ?? new Set()).add(k); return (t as any)[k]; }} }}) as typeof __RAW_{name};\n'
          f'export const __RAW_KEYS_{name} = Object.keys(__RAW_{name});\n')
    open(p, 'w').write(s)
