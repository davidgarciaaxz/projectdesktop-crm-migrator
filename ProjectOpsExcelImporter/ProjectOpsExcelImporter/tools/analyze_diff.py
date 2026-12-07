# Analisis de la diferencia entre el coste de trabajo del MPP y msdyn_plannedcost de Project Operations (solo lectura, offline).
# Entrada (carpeta DATA): el JSON del MPP usado en la importacion (i9016-v3-labor.json) y tres volcados de Dataverse hechos con
#   dotnet run -- dataverse-get --config appsettings.json --url "<url>" > po_tasks.json | po_assign.json | po_team.json
# (msdyn_projecttasks, msdyn_resourceassignments y msdyn_projectteams del proyecto; ver los $select en la cabecera de cada consulta del informe).
# Uso: MPP_ANALYSIS_DIR=<carpeta> MPP_STATE=<import-state.json> python analyze_diff.py [uid_de_tarea ...]
import json, glob, re, os, datetime as dt, collections, sys
SP = os.environ.get('MPP_ANALYSIS_DIR', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data'))
STATE = os.environ.get('MPP_STATE', os.path.join(SP, 'import-state.json'))
mpp = json.load(open(os.path.join(SP, 'i9016-v3-labor.json'), encoding='utf-8'))
state = json.load(open(STATE, encoding='utf-8-sig'))
po_tasks = {t['msdyn_projecttaskid']: t for t in json.load(open(os.path.join(SP, 'po_tasks.json'), encoding='utf-8'))['value']}
po_ass = json.load(open(os.path.join(SP, 'po_assign.json'), encoding='utf-8'))['value']
team = {t['msdyn_projectteamid']: t['msdyn_name'] for t in json.load(open(os.path.join(SP, 'po_team.json'), encoding='utf-8'))['value']}

def D(s):
    return dt.datetime.fromisoformat(s) if s else None

def last_sunday(y, m):
    d = dt.datetime(y, m, 31)
    while d.weekday() != 6: d -= dt.timedelta(days=1)
    return d

def madrid(utc):
    s = last_sunday(utc.year, 3).replace(hour=1); e = last_sunday(utc.year, 10).replace(hour=1)
    return utc + dt.timedelta(hours=2 if s <= utc < e else 1)

def utc_str(s): return madrid(dt.datetime.fromisoformat(s.replace('Z', '')))

def ms(v): return dt.datetime(1970, 1, 1) + dt.timedelta(milliseconds=int(re.search(r'(-?\d+)', v).group(1)))

# Resources / rate series (table A): [(from_date|None, rate)]
res = {r['UniqueId']: r for r in mpp['Resources'] if not r.get('IsNull')}
series = collections.defaultdict(list)
for e in sorted([e for e in mpp['ResourceRateTables'] if e['RateTable'] == 'A' and e['TableIsPopulated']], key=lambda e: (e['ResourceUniqueId'], e['EntryIndex'])):
    first = not series[e['ResourceUniqueId']]
    f = None if first or e['EffectiveFromIsOpen'] or not e['EffectiveFrom'] else D(e['EffectiveFrom']).date()
    series[e['ResourceUniqueId']].append((f, e['StandardRate']['Amount']))

def price(uid, y):
    s = series.get(uid)
    if not s: return 0.0
    day = dt.date(y, 1, 1)
    return [r for f, r in s if f is None or f <= day][-1]

def minutes(t):
    p = t.split()
    return float(p[0]) * (60 if p[1] == 'h' else 1)

def weekdays(a, b):
    n, d = 0, a.date()
    while d <= b.date():
        if d.weekday() < 5: n += 1
        d += dt.timedelta(days=1)
    return n

def split_years(start, finish, hours, out):
    if start.year == finish.year: out[start.year] += hours; return
    parts = {}
    for y in range(start.year, finish.year + 1):
        a = max(start, dt.datetime(y, 1, 1)); b = min(finish, dt.datetime(y, 12, 31, 23, 59))
        parts[y] = weekdays(a, b)
    tot = sum(parts.values()) or 1
    for y, w in parts.items(): out[y] += hours * w / tot

tasks = {t['UniqueId']: t for t in mpp['Tasks']}
taskIds = state['taskIds']
def po_task_ids(uid):
    if str(uid) in taskIds: return [taskIds[str(uid)]]
    return [taskIds[k] for k in taskIds if int(k) >= 1_000_000_000 and int(k) < 1_600_000_000 and (int(k) - 1_000_000_000) // 100 == uid]

# MPP per (task uid, resource uid)
mp = {}
for a in mpp['ResourceAssignments']:
    if a.get('ResourceType') != 'Work' or a.get('TaskUniqueId') is None: continue
    key = (a['TaskUniqueId'], a['ResourceUniqueId'])
    hm = collections.defaultdict(float)
    segs = [s for k, v in a.get('Timephased', {}).items() if 'Regular' in k and isinstance(v, list) for s in v if minutes(s['TotalAmount']) > 0]
    if segs:
        for s in segs: split_years(D(s['Start']), D(s['Finish']), minutes(s['TotalAmount']) / 60, hm)
    elif a.get('Work') and a['Work']['Value'] > 0 and a.get('Start') and a.get('Finish'):
        split_years(D(a['Start']), D(a['Finish']), a['Work']['Value'], hm)
    cur = mp.setdefault(key, {'hours': 0.0, 'cost': 0.0, 'hm': collections.defaultdict(float), 'work': 0.0})
    cur['work'] += a['Work']['Value'] if a.get('Work') else 0
    cur['cost'] += a.get('Cost') or 0
    for y, h in hm.items(): cur['hm'][y] += h

# PO per (root task uid, resource name)
rev = {v: int(k) for k, v in taskIds.items()}
def root(uid): return (uid - 1_000_000_000) // 100 if 1_000_000_000 <= uid < 1_600_000_000 else uid
resname = {r['UniqueId']: (r.get('Name') or '').strip() for r in res.values()}
byname = collections.defaultdict(list)
for uid, n in resname.items(): byname[n].append(uid)
pa = {}
for a in po_ass:
    tid = a['_msdyn_taskid_value']
    if tid not in rev: continue
    ru = root(rev[tid]); name = team.get(a['_msdyn_projectteamid_value'], '')
    uids = byname.get(name, [])
    if len(uids) != 1: continue
    key = (ru, uids[0])
    cur = pa.setdefault(key, {'effort': 0.0, 'cost': 0.0, 'hp': collections.defaultdict(float)})
    cur['effort'] += a.get('msdyn_effort') or 0
    cur['cost'] += a.get('msdyn_plannedcost') or 0
    for p in json.loads(a['msdyn_plannedwork'] or '[]'):
        cur['hp'][madrid(ms(p['Start'])).year] += p['Hours']

# per root task
rows = []
for uid, t in tasks.items():
    if t.get('IsNull') or t.get('IsSummary') or t.get('IsProjectSummaryTask'): continue
    keys = [k for k in mp if k[0] == uid]
    if not keys: continue
    ids = po_task_ids(uid)
    po_cost = sum(po_tasks[i]['msdyn_plannedcost'] for i in ids if i in po_tasks)
    po_eff = sum(po_tasks[i]['msdyn_effort'] for i in ids if i in po_tasks)
    mpp_cost = sum(mp[k]['cost'] for k in keys)
    hours_part = year_part = 0.0; hm_tot = hp_tot = 0.0; ass_eff = 0.0; pp_sum = 0.0
    for k in keys:
        m = mp[k]; p = pa.get(k, {'effort': 0.0, 'cost': 0.0, 'hp': {}})
        Hm = sum(m['hm'].values()); Hp = sum(p['hp'].values())
        pm = sum(h * price(k[1], y) for y, h in m['hm'].items()); pp = sum(h * price(k[1], y) for y, h in p['hp'].items())
        pbar_m = pm / Hm if Hm else 0; pbar_p = pp / Hp if Hp else 0
        hours_part += (Hp - Hm) * pbar_p
        year_part += Hm * (pbar_p - pbar_m)
        hm_tot += Hm; hp_tot += Hp; ass_eff += p['effort']; pp_sum += pp
    diff = po_cost - mpp_cost
    total_part = (hp_tot - hm_tot) * (pp_sum / hp_tot if hp_tot else 0)
    realloc_part = hours_part - total_part
    other = diff - hours_part - year_part
    # dates
    ps = [utc_str(po_tasks[i]['msdyn_scheduledstart']) for i in ids if i in po_tasks]; pe = [utc_str(po_tasks[i]['msdyn_scheduledend']) for i in ids if i in po_tasks]
    ds = (min(ps) - D(t['Start'])).total_seconds() / 3600 if ps and t.get('Start') else None
    de = (max(pe) - D(t['Finish'])).total_seconds() / 3600 if pe and t.get('Finish') else None
    rows.append(dict(total=total_part, realloc=realloc_part, uid=uid, name=t['Name'], mpp=mpp_cost, po=po_cost, diff=diff, hours=hours_part, year=year_part, other=other,
                     hm=hm_tot, hp=hp_tot, mpp_work=sum(mp[k]['work'] for k in keys), eff=po_eff, ass_eff=ass_eff, ds=ds, de=de))

TOL = 0.01
def cat(r):
    t = abs(r['total']) > 0.5; q = abs(r['realloc']) > 0.5; y = abs(r['year']) > 0.5
    parts = [n for n, f in (('horas totales', t), ('reparto entre recursos', q), ('otro año', y)) if f]
    return ' + '.join(parts) if parts else 'otra'
diffs = [r for r in rows if abs(r['diff']) > TOL]
print(f"tareas hoja comparadas {len(rows)}  con diferencia > 0.01: {len(diffs)}  total diff {sum(r['diff'] for r in rows):.2f}")
print(f"atribuible: horas totales {sum(r['total'] for r in diffs):.2f}  reparto entre recursos {sum(r['realloc'] for r in diffs):.2f}  año {sum(r['year'] for r in diffs):.2f}  otra {sum(r['other'] for r in diffs):.2f}")
agg = collections.defaultdict(lambda: [0, 0.0, 0.0, 0.0, 0.0, 0.0])
for r in diffs:
    a = agg[cat(r)]; a[0] += 1; a[1] += r['diff']; a[2] += r['total']; a[5] += r['realloc']; a[3] += r['year']; a[4] += r['other']
for c, a in agg.items(): print(f"{c:48s} tareas {a[0]:3d}  diff {a[1]:9.2f}  horas totales {a[2]:9.2f}  reparto {a[5]:9.2f}  año {a[3]:9.2f}  otra {a[4]:9.2f}")
print('\nHoras totales: MPP work', round(sum(r['mpp_work'] for r in rows), 2), ' MPP timephased', round(sum(r['hm'] for r in rows), 2), ' PO plannedwork', round(sum(r['hp'] for r in rows), 2),
      ' PO task effort', round(sum(r['eff'] for r in rows), 2), ' PO assignments effort', round(sum(r['ass_eff'] for r in rows), 2))
print('Fechas (tareas con diff): inicio distinto >1h', sum(1 for r in diffs if r['ds'] is not None and abs(r['ds']) > 1), ' fin distinto >1h', sum(1 for r in diffs if r['de'] is not None and abs(r['de']) > 1))
print('\nTop 10:')
for r in sorted(diffs, key=lambda r: -abs(r['diff']))[:10]:
    print(f"task {r['uid']} {r['name'][:38]:38s} [{cat(r)}] diff {r['diff']:8.2f} (tot {r['total']:8.2f} reparto {r['realloc']:8.2f} año {r['year']:8.2f} otra {r['other']:8.2f})  "
          f"h MPP work {r['mpp_work']:.2f}/tp {r['hm']:.2f} PO effort {r['eff']:.2f}/ass {r['ass_eff']:.2f}/plannedwork {r['hp']:.2f}  dStart {r['ds'] if r['ds'] is None else round(r['ds'],1)}h dEnd {r['de'] if r['de'] is None else round(r['de'],1)}h")
json.dump(rows, open(os.path.join(SP, 'diff_rows.json'), 'w'), default=str)

if len(sys.argv) > 1:
    for uid in map(int, sys.argv[1:]):
        print('\nTASK', uid, tasks[uid]['Name'])
        for k in [k for k in mp if k[0] == uid]:
            m = mp[k]; p = pa.get(k)
            print('  res', k[1], resname[k[1]][:30], 'MPP work', round(m['work'], 2), 'cost', round(m['cost'], 2), dict((y, round(h, 2)) for y, h in m['hm'].items()),
                  '| PO effort', p and round(p['effort'], 2), 'cost', p and round(p['cost'], 2), p and dict((y, round(h, 2)) for y, h in p['hp'].items()), 'price', [price(k[1], y) for y in (2025, 2026, 2027)])
