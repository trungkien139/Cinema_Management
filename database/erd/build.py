"""Build documentation artifacts from metadata.json; never connects to a database."""
import html
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
snapshot = json.loads((ROOT / 'metadata.json').read_text())
tables = snapshot['tables']
services = ['catalog', 'seat', 'booking', 'payment', 'notification']
colors = ['#2563eb', '#0f766e', '#7c3aed', '#c2410c', '#be185d']
nodes, links = {}, {}
lookup = {(t['database'], t['oid']): t for t in tables}
by_name = {f"{t['schema']}.{t['name']}": t for t in tables}

# Application references, not PostgreSQL foreign keys. Arrays/snapshots/events
# deliberately retain their real column types and do not become SQL constraints.
logical = [
    ('catalog.showtimes', 'showtime_id', 'seat.seats', 'showtime_id', 'Suất chiếu / API'),
    ('catalog.showtimes', 'showtime_id', 'booking.bookings', 'showtime_id', 'Snapshot suất chiếu'),
    ('catalog.movies', 'movie_id', 'booking.bookings', 'snapshot_movie_id', 'Snapshot phim'),
    ('catalog.rooms', 'room_id', 'booking.bookings', 'snapshot_room_id', 'Snapshot phòng'),
    ('booking.users', 'id', 'seat.seat_holds', 'user_id', 'Chủ giữ ghế'),
    ('seat.seat_holds', 'hold_id', 'booking.bookings', 'hold_ids', 'API; mảng hold_ids'),
    ('booking.bookings', 'booking_id', 'payment.payments', 'booking_id', 'API thanh toán'),
    ('booking.users', 'id', 'payment.payments', 'user_id', 'ID người thanh toán'),
    ('booking.bookings', 'booking_id', 'notification.notifications', 'booking_id', 'Sự kiện Kafka'),
    ('booking.bookings', 'booking_id', 'notification.notification_aggregates', 'booking_id', 'Phiên bản sự kiện'),
    ('catalog.showtimes', 'showtime_id', 'catalog.catalog_events', 'showtime_id', 'Sự kiện; không có FK'),
    ('catalog.showtimes', 'showtime_id', 'booking.reporting_sessions', 'showtime_id', 'Projection báo cáo'),
    ('booking.bookings', 'booking_id', 'booking.ticket_scans', 'booking_id', 'Lịch sử kiểm vé; không có FK'),
]

def uid(t):
    return f"{t['schema']}.{t['name']}"

for service_index, service in enumerate(services):
    y = 150
    for t in (t for t in tables if t['schema'] == service):
        t['_x'], t['_y'] = 80 + service_index * 760, y
        t['_height'] = 76 + len(t['columns']) * 23
        y += t['_height'] + 70
        pk = {a for c in t['constraints'] if c['contype'] == 'p' for a in c['conkey']}
        cols = [{**c, 'is_primary_key': c['attnum'] in pk} for c in t['columns']]
        constraints = {}
        for kind, key in [('p', 'primary_key'), ('u', 'unique_constraint')]:
            constraints[key] = [{'name': c['name'], 'columns': [{'column': next(a['name'] for a in cols if a['attnum'] == n)} for n in c['conkey']]} for c in t['constraints'] if c['contype'] == kind]
        fk_rows = []
        for c in t['constraints']:
            if c['contype'] != 'f':
                continue
            target = lookup[t['database'], c['target_oid']]
            fk_rows.append({'name': c['name'], 'columns': [{'local_column': next(a['name'] for a in cols if a['attnum'] == local), 'referenced': next(a['name'] for a in target['columns'] if a['attnum'] == remote), 'references': uid(target), 'references_table_name': target['name']} for local, remote in zip(c['conkey'], c['confkey'])]})
        notes = [f"Database: {t['database']}. Schema: {t['schema']}. Cấu trúc đọc ngày {snapshot['capturedOn']}."]
        notes += [f"LOGIC (không phải FK): {a}.{ac} → {b}.{bc}: {label}" for a, ac, b, bc, label in logical if uid(t) in (a, b)]
        nodes[uid(t)] = {'id': uid(t), 'type': 'table', 'selected': False, 'x': t['_x'], 'y': t['_y'], 'color': colors[service_index], 'ports': [], 'portsInOrder': [], 'portsOutOrder': [], 'otherInfo': {'data': {'name': t['name'], 'schema': t['schema'], 'columns': cols, **constraints, 'foreign_key': fk_rows}, 'note': '\n'.join(notes), 'metadata': {'data_failed': False, 'is_promise': False}}}

def add_port(t, attnum, alignment, link_id):
    node = nodes[uid(t)]
    name = f'coll-port-{attnum}-{alignment}'
    port_id = f'{uid(t)}:{name}'
    port = next((p for p in node['ports'] if p['id'] == port_id), None)
    if port is None:
        port = {'id': port_id, 'type': 'onetomany', 'name': name, 'alignment': alignment, 'parentNode': uid(t), 'links': []}
        node['ports'].append(port)
    port['links'].append(link_id)
    return port_id

physical = []
for t in tables:
    for c in t['constraints']:
        if c['contype'] != 'f':
            continue
        target = lookup[t['database'], c['target_oid']]
        for local, remote in zip(c['conkey'], c['confkey']):
            link_id = f"fk:{uid(t)}:{c['name']}:{local}"
            source_port = add_port(target, remote, 'right', link_id)
            target_port = add_port(t, local, 'right', link_id)
            sy = target['_y'] + 70 + remote * 23
            ty = t['_y'] + 70 + local * 23
            links[link_id] = {'id': link_id, 'type': 'onetomany', 'locked': True, 'selected': False, 'source': uid(target), 'target': uid(t), 'sourcePort': source_port, 'targetPort': target_port, 'color': '#475569', 'width': 1, 'labels': [], 'points': [{'id': link_id + ':s', 'x': target['_x'] + 180, 'y': sy}, {'id': link_id + ':t', 'x': t['_x'] + 180, 'y': ty}], 'data': {'local_table_uid': uid(t), 'local_column_attnum': local, 'referenced_table_uid': uid(target), 'referenced_column_attnum': remote}}
            physical.append((uid(target), next(a['name'] for a in target['columns'] if a['attnum'] == remote), uid(t), next(a['name'] for a in t['columns'] if a['attnum'] == local), c['name']))

diagram = {'version': 1, 'data': {'id': 'cinemax-overall', 'offsetX': 0, 'offsetY': 0, 'zoom': 25, 'gridSize': 0, 'layers': [{'id': 'links', 'type': 'diagram-links', 'isSvg': True, 'transformed': True, 'models': links}, {'id': 'nodes', 'type': 'diagram-nodes', 'isSvg': False, 'transformed': True, 'models': nodes}]}}
(ROOT / 'CineMax_TongThe.pgerd').write_text(json.dumps(diagram, ensure_ascii=False, indent=2) + '\n')

height = max(t['_y'] + t['_height'] for t in tables) + 130
width = 3940
escape = lambda s: html.escape(str(s), quote=True)
svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">', '<style>text{font-family:Arial,sans-serif}.column{font-size:15px}.type{fill:#64748b;font-size:12px}</style>', '<rect width="100%" height="100%" fill="#f8fafc"/>', '<text x="60" y="40" font-size="26" font-weight="bold">CineMax — ERD tổng thể · 5 database / 25 bảng</text>', '<text x="60" y="72" font-size="17">Nét liền: khóa ngoại thật · Nét đứt màu cam: liên kết logic / snapshot / sự kiện, không có FK.</text>', '<text x="60" y="99" font-size="16">Cấu trúc ngày 02/12/2026 · Primary và standby cùng cấu trúc · Không chứa dữ liệu người dùng.</text>']
for i, service in enumerate(services):
    x = 80 + i * 760
    svg.append(f'<text x="{x}" y="132" fill="{colors[i]}" font-size="21" font-weight="bold">cinema_{service}</text>')

def anchor(table, col, right):
    t = by_name[table]
    index = next(i for i, c in enumerate(t['columns']) if c['name'] == col)
    return t['_x'] + (640 if right else 0), t['_y'] + 67 + index * 23

for dashed, edges in [(False, physical), (True, logical)]:
    for index, (a, ac, b, bc, label) in enumerate(edges):
        assert a in by_name and b in by_name
        same = by_name[a]['schema'] == by_name[b]['schema']
        rightward = by_name[a]['_x'] <= by_name[b]['_x']
        sx, sy = anchor(a, ac, True if same else rightward)
        tx, ty = anchor(b, bc, True if same else not rightward)
        lane = max(sx, tx) + 15 + index % 5 * 12 if same else (sx + tx) / 2
        color = '#d97706' if dashed else '#64748b'
        dash = ' stroke-dasharray="9 6"' if dashed else ''
        svg.append(f'<path d="M{sx},{sy} H{lane} V{ty} H{tx}" fill="none" stroke="{color}" stroke-width="1.8"{dash}><title>{escape(a+"."+ac+" → "+b+"."+bc+": "+label)}</title></path>')
        svg.append(f'<circle cx="{tx}" cy="{ty}" r="3" fill="{color}"/>')

for t in tables:
    x, y, h = t['_x'], t['_y'], t['_height']
    color = colors[services.index(t['schema'])]
    pk = {n for c in t['constraints'] if c['contype'] == 'p' for n in c['conkey']}
    fk = {n for c in t['constraints'] if c['contype'] == 'f' for n in c['conkey']}
    svg += [f'<rect x="{x}" y="{y}" width="640" height="{h}" rx="8" fill="white" stroke="{color}"/>', f'<rect x="{x}" y="{y}" width="640" height="42" rx="8" fill="{color}"/>', f'<text x="{x+15}" y="{y+28}" fill="white" font-size="19" font-weight="bold">{escape(uid(t))}</text>']
    for index, c in enumerate(t['columns']):
        tag = ('PK ' if c['attnum'] in pk else '') + ('FK ' if c['attnum'] in fk else '')
        svg.append(f'<text class="column" x="{x+14}" y="{y+72+index*23}">{escape(tag+c["name"])}</text>')
        svg.append(f'<text class="type" x="{x+405}" y="{y+72+index*23}">{escape(c["cltype"])}</text>')
svg.append('</svg>')
(ROOT / 'CineMax_TongThe.svg').write_text('\n'.join(svg))
(ROOT / 'relationships.json').write_text(json.dumps({'physicalForeignKeyCount': sum(c['contype'] == 'f' for t in tables for c in t['constraints']), 'physicalColumnLinks': physical, 'logicalReferences': logical}, ensure_ascii=False, indent=2) + '\n')
print(f'Built {len(nodes)} tables, {len(links)} physical column links, {len(logical)} documented logical references.')
