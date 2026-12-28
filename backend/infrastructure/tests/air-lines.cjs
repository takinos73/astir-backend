const assert=require("node:assert/strict");
module.exports=async({db,exec,rows,admin,asRole,inventory,system,links,staged,linkSQL,productionHistorySQL,utilityHistorySQL})=>{
 const adapt=q=>q.replaceAll("U-SYS-001",system)
  .replaceAll("e19ce4fd-ddf5-4a93-bb92-85281563cbf5",staged[0].id)
  .replaceAll("6a74abdd-ff4d-48ce-9392-b82e34d76073",staged[1].id)
  .replace(/U-M-00([4567])/g,(_,i)=>i>=6?staged[i-6].code:links.find(x=>Number(x.pid)===(i==="4"?27:33)).code);
 const up=adapt(inventory("100_air_lines.up.sql")),down=adapt(inventory("100_air_lines.down.sql"));
 await exec("RESET SESSION AUTHORIZATION; CREATE TABLE public.maintenance_reports(asset_id int,status text); GRANT SELECT ON public.maintenance_reports TO astircmms_user");
 await exec(admin);
 await exec(`UPDATE public.assets SET active=false WHERE id IN (1,2,3,27,33);
 UPDATE public.maintenance_tasks SET id=id-2500,impact='normal',duration_min=50,
  task='Αντικατάσταση φίλτρου',section='ΦΙΛΤΡΑ ΑΕΡΟΣ',
  unit=CASE id WHEN 5005 THEN 'Τελικό φίλτρο AF2006Μ 0,1μ/0,5ppm.' ELSE 'Προφίλτρο AF2006P 3μm' END,
  planned_start_at='2027-07-25 08:00+03'::timestamptz+interval '50 minutes'*(id-5005),
  due_date='2027-07-25 08:50+03'::timestamptz+interval '50 minutes'*(id-5005) WHERE id IN (5005,5006);
 UPDATE public.maintenance_tasks SET id=2507,task='Έλεγχος σωστής λειτουργίας',duration_min=15,frequency_hours=480,
  impact='normal',section='ΣΥΣΤΗΜΑ  ΕΞΥΔΑΤΩΣΗΣ',unit='Βαλβίδες εξυδάτωσης',due_date='2027-01-22 05:12:19.377+02' WHERE id=5007;
 UPDATE public.task_executions SET task_id=2507 WHERE id=5002;
 INSERT INTO public.preventive_packages(id,title,interval_months,tasks)
 VALUES(21,'ΕΤΗΣΙΑ ΠΡΟΛΗΠΤΙΚΗ ΣΥΝΤΗΡΗΣΗ ΦΙΛΤΡΑΝΣΗ ΠΕΠΙΕΣΜΕΝΟΥ ΑΕΡΑ',12,'[{},{}]');
 INSERT INTO public.preventive_package_assignments VALUES(18,28,21,'2027-06-25');
 INSERT INTO public.preventive_package_visits VALUES(21,18,NULL,'2027-06-25','{"tasks":[{},{}]}');
 INSERT INTO public.preventive_package_visit_tasks VALUES(11001,21,2505,1),(11002,21,2506,2);
 SAVEPOINT before_lines; UPDATE public.maintenance_tasks SET duration_min=40 WHERE id=2505`);
 await assert.rejects(exec(up),/source work changed/);
 await exec("ROLLBACK TO before_lines");
 await exec(up);
 assert.equal((await rows(inventory("101_air_lines.production.sql")))[0].flag,'OK');
 await exec("SAVEPOINT after_lines");
 await assert.rejects(exec(up),/identity or state/);
 await exec("ROLLBACK TO after_lines");
 await asRole("astir_infra_inspector");
 const areas=await rows(adapt(inventory("101_air_lines.infrastructure.sql")));
 assert.deepEqual(areas.map(a=>[a.flag,Number(a.minutes)]),[['OK',15],['OK',50],['OK',50]]);
 await asRole("astir_utilities_reader");
 const query=async(q,...params)=>(await db.query(adapt(q),params)).rows;
 const [link]=await query(linkSQL,system,areas[0].code);
 assert.equal(Number(link.production_id),28);
 assert.equal((await query(utilityHistorySQL,system,areas[0].code,link.revision,28)).length,1);
 for(const a of [...staged,...areas.slice(1)])assert.equal((await query(linkSQL,system,a.code)).length,0);
 const steps=await rows("SELECT steps FROM infrastructure.utility_preventive WHERE code IN ('"+areas.slice(1).map(a=>a.code).join("','")+"') ORDER BY code");
 assert.deepEqual(steps.flatMap(p=>p.steps.map(s=>s.start)).sort(),["08:00:00","08:25:00","08:50:00","09:15:00"]);
 await exec(admin);
 assert.equal((await query(productionHistorySQL,28,'0000','ΑΕΡΟΦΥΛΑΚΙΑ'))[0].work.length,3);
 await exec("RESET SESSION AUTHORIZATION; UPDATE infrastructure.preventive_plans SET version=version+1 WHERE steps->0->>'legacy_group'='28'");
 await exec(admin);
 await assert.rejects(exec(down),/changed or in use/);
 await exec("ROLLBACK TO after_lines");
 await exec(down);
 assert.deepEqual((await rows(inventory("097_receivers.review.sql"))).map(x=>x.inventory),["OK","OK","OK"]);
 console.log("PASS AIR-100 schedule split, group-only history, drift, replay and rollback");
};
