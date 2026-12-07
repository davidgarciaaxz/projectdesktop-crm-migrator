# Offline: efecto del reparto de esfuerzo de Project Operations (a partes iguales entre las asignaciones de la tarea) sobre el coste de trabajo, en los JSON del MPP.
# (a) asignaciones Work con Work = 0 en tareas donde otros recursos tienen horas; (b) tareas con 2+ recursos con horas y reparto desigual (> 1 h respecto al igual).
# Uso: python effort_distribution.py <carpeta_con_los_json> [diff_rows.json de analyze_diff.py para atribuir el reparto de I-9016]
import json, glob, os, re, sys, datetime as dt, collections

folder = sys.argv[1]
diff_rows = {r['uid']: r for r in json.load(open(sys.argv[2], encoding='utf-8'))} if len(sys.argv) > 2 else {}
ZERO = 0.005
UNEVEN = 1.0


def D(s): return dt.datetime.fromisoformat(s) if s else None


def hours(w):
    if not w or w.get('Value') is None: return 0.0
    return w['Value'] * {'Hours': 1, 'Minutes': 1 / 60, 'Days': 8, 'Weeks': 40}.get(w.get('Units'), 1)


def analyze(path):
    d = json.load(open(path, encoding='utf-8-sig'))
    if "Tasks" not in d: return None, None
    series = collections.defaultdict(list)
    for e in sorted([e for e in d.get('ResourceRateTables', []) if e['RateTable'] == 'A' and e['TableIsPopulated']], key=lambda e: (e['ResourceUniqueId'], e['EntryIndex'])):
        first = not series[e['ResourceUniqueId']]
        f = None if first or e['EffectiveFromIsOpen'] or not e['EffectiveFrom'] else D(e['EffectiveFrom']).date()
        series[e['ResourceUniqueId']].append((f, e['StandardRate']['Amount']))

    def price(uid, year):
        s = series.get(uid)
        if not s: return 0.0
        day = dt.date(year, 1, 1)
        return [r for f, r in s if f is None or f <= day][-1]

    tasks = {t['UniqueId']: t for t in d['Tasks']}
    by_task = collections.defaultdict(dict)
    for a in d['ResourceAssignments']:
        if a.get('ResourceType') != 'Work' or a.get('TaskUniqueId') is None: continue
        by_task[a['TaskUniqueId']].setdefault(a['ResourceUniqueId'], a)   # una asignacion por tarea y recurso (el importador omite duplicados)
    out = collections.defaultdict(float)
    per_task = {}
    for uid, ass in by_task.items():
        t = tasks.get(uid)
        if not t or t.get('IsSummary') or t.get('IsNull') or len(ass) < 2: continue
        year = D(t['Start']).year if t.get('Start') else 2026
        items = []
        for ruid, a in ass.items():
            h = hours(a.get('Work')); cost = a.get('Cost') or 0.0
            items.append((ruid, h, cost, cost / h if h > ZERO else price(ruid, year)))
        total = sum(i[1] for i in items)
        nz = [i for i in items if i[1] > ZERO]
        zeros = [i for i in items if i[1] <= ZERO]
        if total <= ZERO or not nz: continue
        mpp_cost = sum(i[2] for i in items)
        equal_all = sum(total / len(items) * i[3] for i in items)
        equal_nz = sum(total / len(nz) * i[3] for i in nz)
        a_flag = len(zeros) > 0
        b_flag = len(nz) >= 2 and max(abs(i[1] - total / len(nz)) for i in nz) > UNEVEN
        sigs = {tuple(series.get(i[0], [])) for i in nz}
        distinct = b_flag and len(sigs) > 1
        per_task[uid] = dict(a=a_flag, b=b_flag, distinct=distinct, zeros=len(zeros), mpp=mpp_cost, equal_all=equal_all, equal_nz=equal_nz,
                             resources=[i[0] for i in nz], level=t.get('OutlineLevel') or 1)
        if a_flag:
            out['a_tasks'] += 1; out['a_assign'] += len(zeros)
            out['a_effect'] += equal_all - equal_nz        # coste que se evitaria al no crear las asignaciones a 0 h
            out['a_effect_abs'] += abs(equal_all - equal_nz)
        if b_flag:
            out['b_tasks'] += 1
            out['b_effect'] += equal_nz - mpp_cost          # coste afectado por el reparto igual entre los recursos con horas
            out['b_effect_abs'] += abs(equal_nz - mpp_cost)
        if a_flag and b_flag: out['both_tasks'] += 1
        out['err_all'] += equal_all - mpp_cost
        out['err_nz'] += equal_nz - mpp_cost
        out['err_all_abs'] += abs(equal_all - mpp_cost)
        out['err_nz_abs'] += abs(equal_nz - mpp_cost)
    n_tasks = sum(1 for t in d['Tasks'] if not t.get('IsNull') and not t.get('IsProjectSummaryTask'))
    max_level = max((t.get('OutlineLevel') or 1 for t in d['Tasks'] if not t.get('IsNull') and not t.get('IsProjectSummaryTask')), default=1)
    out['n_tasks'] = n_tasks
    out['max_level'] = max_level
    return out, per_task


rows_b = []
total = collections.defaultdict(float)
print(f"{'file':26s} {'a:tasks':>7s} {'a:asg0h':>7s} {'a:eur(abs)':>11s} {'b:tasks':>7s} {'b:eur(abs)':>11s} {'both':>5s} {'err_all':>10s} {'err_nz':>10s}")
for path in sorted(glob.glob(os.path.join(folder, '*.json'))):
    out, per_task = analyze(path)
    if out is None: print("(omitido, no es un volcado de MPP): " + os.path.basename(path)); continue
    name = (re.search(r'I-\d{4}', os.path.basename(path)) or re.search(r'.{10}', os.path.basename(path))).group(0)
    print(f"{name:26s} {out['a_tasks']:7.0f} {out['a_assign']:7.0f} {out['a_effect_abs']:11.2f} {out['b_tasks']:7.0f} {out['b_effect_abs']:11.2f} {out['both_tasks']:5.0f} {out['err_all']:10.2f} {out['err_nz']:10.2f}")
    for k, v in out.items():
        if k not in ('n_tasks', 'max_level'): total[k] += v
    sel = {u: p for u, p in per_task.items() if p['distinct']}
    resources = {r for p in sel.values() for r in p['resources']}
    new_tasks = sum(len(p['resources']) for p in sel.values())
    rows_b.append((name, len(sel), len(resources), sum(p['mpp'] for p in sel.values()), sum(p['equal_nz'] for p in sel.values()),
                   sum(p['equal_nz'] - p['mpp'] for p in sel.values()), sum(abs(p['equal_nz'] - p['mpp']) for p in sel.values()), new_tasks,
                   out['n_tasks'], out['n_tasks'] + new_tasks, out['max_level'], max(out["max_level"], max((p["level"] for p in sel.values()), default=0) + 1)))
    if '9016' in path and diff_rows:
        att = collections.defaultdict(float)
        for uid, p in per_task.items():
            r = diff_rows.get(uid)
            if not r: continue
            att['real_reparto'] += r['realloc']
            att['a'] += p['equal_all'] - p['equal_nz'] if p['a'] else 0.0
            att['b'] += p['equal_nz'] - p['mpp'] if p['b'] else 0.0
        i9016 = dict(att)
print('-' * 120)
print(f"{'TOTAL':26s} {total['a_tasks']:7.0f} {total['a_assign']:7.0f} {total['a_effect_abs']:11.2f} {total['b_tasks']:7.0f} {total['b_effect_abs']:11.2f} {total['both_tasks']:5.0f} {total['err_all']:10.2f} {total['err_nz']:10.2f}")
print('\nCaso (b) solo con PERFILES DISTINTOS (serie de tarifas distinta entre los recursos con horas): por proyecto')
print(f"{'file':8s} {'tasks':>6s} {'resources':>9s} {'MPP cost':>12s} {'equal cost':>12s} {'net diff':>11s} {'abs diff':>11s} {'new tasks':>9s} {'tasks now':>9s} {'tasks after':>11s} {'max lvl now':>11s} {'lvl after':>9s}")
for r in rows_b:
    print(f"{r[0]:8s} {r[1]:6d} {r[2]:9d} {r[3]:12.2f} {r[4]:12.2f} {r[5]:11.2f} {r[6]:11.2f} {r[7]:9d} {r[8]:9d} {r[9]:11d} {r[10]:11d} {r[11]:9d}")
print(f"{'TOTAL':8s} {sum(r[1] for r in rows_b):6d} {'-':>9s} {sum(r[3] for r in rows_b):12.2f} {sum(r[4] for r in rows_b):12.2f} {sum(r[5] for r in rows_b):11.2f} {sum(r[6] for r in rows_b):11.2f} {sum(r[7] for r in rows_b):9d}")
print('Limites: 3000 tareas por proyecto, 10 niveles. "lvl after" = nivel maximo de las tareas convertidas + 1 (o el actual si es mayor).')
print('\n(a) asignaciones con 0 h en tareas con otros recursos con horas; eur = |coste con reparto igual entre TODAS - coste con reparto igual entre las que tienen horas|')
print('(b) tareas con 2+ recursos con horas y reparto desigual (> 1 h); eur = |coste con reparto igual entre las que tienen horas - coste MPP|')
print('err_all / err_nz: diferencia firmada total (modelo de reparto igual - coste MPP) con y sin las asignaciones a 0 h')
if diff_rows and 'i9016' in dir():
    print('\nI-9016: reparto atribuido por Project Operations (realloc) %.2f ; modelo (a) %.2f + (b) %.2f = %.2f' % (i9016['real_reparto'], i9016['a'], i9016['b'], i9016['a'] + i9016['b']))
