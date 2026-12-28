-- PROD NEW. Read only. Expect five OK. ID 28 excluded.
SELECT r.*,CASE WHEN ok THEN 'OK' ELSE 'REVIEW' END AS flag FROM (WITH station AS (
 SELECT a.id,btrim(a.model) AS model,btrim(a.serial_number::text) AS sn,a.active
 FROM public.assets a JOIN public.lines l ON l.id=a.line_id WHERE upper(btrim(l.name))='AIR STATION'
 )
 SELECT p.pid,p.model,p.sn,coalesce(a.model=p.model AND a.sn=p.sn AND a.active
   AND (SELECT count(*) FROM public.assets WHERE upper(btrim(serial_number::text))=p.sn)=1,false) AS ok
 FROM (VALUES
 (1,'CSD 125(T) SFC','2029','CSD 125(T) SFC SN','Αεροσυμπιεστής','KAESER','933701f4-3184-469c-9b3a-93e3b349d6f6'::uuid,'U-M-002'),
 (2,'CSDX 137','3015','CSDX 137','Αεροσυμπιεστής',NULL,NULL,NULL),
 (3,'DSDX 243','1697','DSDX 243','Αεροσυμπιεστής','KAESER','f3565ed6-d2dd-459d-8a5d-bd2caa1720c3','U-M-001'),
 (27,'KAESER TH-371-FE (ΞΗΡΑΝΤΗΣ )','1019/9.5363.40010','TH-371-FE','Ξηραντής','KAESER',NULL,NULL),
 (33,'ATLAS SCOPCO FX21','ITJ669439','FX21','Ξηραντής',NULL,NULL,NULL)
 ) p(pid,model,sn,target_model,category,maker,uid,code) LEFT JOIN station a ON a.id=p.pid) r ORDER BY pid;
