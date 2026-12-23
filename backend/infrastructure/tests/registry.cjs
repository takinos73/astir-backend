// Intentionally in-memory only. Never read DATABASE_URL or the application pool.
const { PGlite } = require('@electric-sql/pglite');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const migration = direction => fs.readFileSync(
  path.join(__dirname, '../migrations', '001_registry.' + direction + '.sql'), 'utf8');
const up = migration('up');
const down = migration('down');

async function run() {
  const db = new PGlite();
  const sql = (query, params = []) => db.query(query, params);
  const one = async (...args) => (await sql(...args)).rows[0];
  const rejected = async (query, code, params = []) =>
    assert.rejects(sql(query, params), { code });
  const blockedMigration = async (script, code) => {
    await assert.rejects(db.exec(script), { code });
    await db.exec('ROLLBACK');
  };
  const system = (name, category = 'UTILITIES') => one(
    'INSERT INTO infrastructure.systems(category_id,name) SELECT id,$1 FROM infrastructure.categories WHERE code=$2 RETURNING *',
    [name, category]);
  const place = name => one('INSERT INTO infrastructure.locations(name) VALUES ($1) RETURNING *', [name]);
  const machine = (s,l,a,name,sn=null) => one(
    "INSERT INTO infrastructure.assets(system_id,location_id,area_id,kind,name,equipment_type,serial_number) VALUES ($1,$2,$3,'EQUIPMENT',$4,'Unit',$5) RETURNING *",
    [s.id,l.id,a?.id,name,sn]);
  const archive = (table,row,restore=false) => sql(
    'UPDATE infrastructure.' + table + ' SET archived_at=' + (restore ? 'NULL' : 'now()') + ' WHERE id=$1',[row.id]);
  try {
    await db.exec("CREATE TABLE public.assets(id integer PRIMARY KEY, name text); INSERT INTO public.assets VALUES(1,'Production sentinel')");
    const baseline = await one("SELECT current_setting('search_path') AS path, 'assets'::regclass::oid AS oid");
    await db.exec(up);
    await blockedMigration(up, '42P06');
    assert.equal((await one("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='infrastructure'")).n, 5);
    assert.equal((await one("SELECT count(*)::int AS n FROM pg_constraint WHERE contype='f' AND connamespace='infrastructure'::regnamespace AND confrelid NOT IN (SELECT oid FROM pg_class WHERE relnamespace='infrastructure'::regnamespace)")).n, 0);
    await db.exec('CREATE TABLE infrastructure.unexpected_object(id int)');
    await blockedMigration(down,'2BP01');
    assert.equal((await one('SELECT count(*)::int AS n FROM infrastructure.categories')).n,2);
    await db.exec('DROP TABLE infrastructure.unexpected_object');
    await db.exec(down);
    assert.equal((await one("SELECT to_regnamespace('infrastructure') AS schema")).schema,null);
    await db.exec(up);
    console.log('PASS clean install, collision guard, no external FKs, atomic rollback, reinstall');

    await assert.rejects(system('Lift','FACILITIES_FIRE'),{code:'23503'});
    await db.exec("SET infrastructure.actor_ref = 'test-admin'");
    const air=await system('Compressed Air'), power=await system('Electrical Power');
    const station=await place('Air Station'), office=await place('Offices');
    await assert.rejects(system('  compressed   AIR '),{code:'23505'});
    await assert.rejects(place('Air  Station'),{code:'23505'});
    await assert.rejects(place('   '),{code:'23514'});
    const zone=await one("INSERT INTO infrastructure.assets(system_id,location_id,kind,name,bounds) VALUES ($1,$2,'AREA','Room','Floor and access') RETURNING *",[air.id,station.id]);
    const dryer=await machine(air,station,zone,'Dryer');
    const panel=await machine(power,station,zone,'Panel','   ');
    assert.equal(panel.serial_number,null);
    assert.equal(dryer.model,null);
    assert.equal(zone.code,'U-Z-001');
    assert.equal(dryer.code,'U-M-001');
    assert.equal(panel.code,'U-M-002');
    assert.equal(station.code,'LOC-001');
    assert.equal(panel.area_id,zone.id);
    await assert.rejects(machine(air,office,zone,'Wrong place'),{code:'23503'});
    await assert.rejects(machine(air,station,dryer,'Wrong parent'),{code:'23503'});
    await assert.rejects(machine(air,station,zone,' dryer '),{code:'23505'});
    await rejected('UPDATE infrastructure.assets SET area_id=id WHERE id=$1','23514',[zone.id]);
    await rejected("UPDATE infrastructure.assets SET bounds=' ' WHERE id=$1",'23514',[zone.id]);
    await rejected("UPDATE infrastructure.assets SET equipment_type=NULL WHERE id=$1",'23514',[panel.id]);
    await rejected('UPDATE infrastructure.assets SET location_id=$1 WHERE id=$2','23503',[office.id,zone.id]);
    await sql("UPDATE infrastructure.assets SET serial_number='  Demo-01  ' WHERE id=$1",[panel.id]);
    await assert.rejects(machine(air,office,null,'Test','demo-01'),{code:'23505'});
    await sql("UPDATE infrastructure.categories SET archived_at=NULL WHERE code='FACILITIES_FIRE'");
    const other=await system('Building','FACILITIES_FIRE');
    await assert.rejects(machine(other,station,zone,'Cross category'),{code:'23503'});
    await rejected('UPDATE infrastructure.assets SET system_id=$1 WHERE id=$2','23514',[other.id,dryer.id]);
    console.log('PASS inactive Facilities, shared locations, optional Model/SN, duplicates, area constraints');

    for (const [table,row] of [['assets',zone],['locations',station],['systems',air]]) {
      await assert.rejects(archive(table,row),{code:'23503'});
    }
    await archive('assets',dryer);
    await archive('assets',panel);
    await archive('assets',zone);
    await archive('systems',air);
    await archive('locations',station);
    await assert.rejects(archive('assets',dryer,true),{code:'23503'});
    await archive('locations',station,true);
    await archive('systems',air,true);
    await archive('assets',zone,true);
    await archive('assets',dryer,true);
    await archive('assets',panel,true);
    await sql("UPDATE infrastructure.assets SET name='Dryer 02' WHERE id=$1",[dryer.id]);
    await rejected("UPDATE infrastructure.assets SET code='new' WHERE id=$1",'23514',[dryer.id]);
    await rejected('DELETE FROM infrastructure.assets','23514');
    await rejected('TRUNCATE infrastructure.audit_events','23514');
    await rejected('UPDATE infrastructure.audit_events SET action=action','23514');
    await rejected('DELETE FROM infrastructure.audit_events','23514');
    const events=await sql('SELECT action,actor_ref FROM infrastructure.audit_events WHERE entity_id=$1',[dryer.id]);
    assert.deepEqual(events.rows.map(r=>r.action).sort(),['ARCHIVE','CREATE','RESTORE','UPDATE']);
    assert.ok(events.rows.every(r=>r.actor_ref==='test-admin'));
    await blockedMigration(down,'P0001');
    assert.equal((await one('SELECT code FROM infrastructure.assets WHERE id=$1',[dryer.id])).code,dryer.code);
    assert.deepEqual(await one("SELECT current_setting('search_path') AS path, 'assets'::regclass::oid AS oid"),baseline);
    assert.deepEqual((await sql('SELECT * FROM public.assets')).rows,[{id:1,name:'Production sentinel'}]);
    console.log('PASS archive, restore, rename, immutable codes, audit, populated rollback refusal, public sentinel');
  } finally { await db.close(); }
}
run().catch(error=>{console.error(error.message,error.code,error.detail,error.where,error.stack?.slice(0,800));process.exitCode=1;});
