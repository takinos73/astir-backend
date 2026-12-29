# ASTIR CMMS · Infrastructure registry 001

## 7.6.2 · System Preventive Packages

The two 106 discovery queries run separately under PROD NEW and the infrastructure inspector.
They are read-only. Package PP0022 and Production visit 25 remain active until a separate cutover.

1. Check the latest backup and the 45 results of pgadmin/105_execution.verify.sql.
2. In ASTIR CMMS - PROD NEW on astircmms, use a fresh pgAdmin Query Tool with Auto-commit ON.
   Run pgadmin/107_system_pp.up.sql in full. Run pgadmin/108_system_pp.verify.sql and expect 48 OK.
3. Deploy the application with UTILITIES_SYSTEM_PP disabled. Enable it with the value true
   after verification. Existing Utilities role and feature settings still apply.
4. Open Utilities → System View → System PP. A system package has exactly one system target.
   Each step requires at least one active approved area in that system. The scope is an explicit
   list. Adding an area to inventory never adds it to existing plans. Area names are captured at
   creation or scope revision. A participating area cannot be moved or archived while in use.
   Coverage edits stop at the first logged step or attached document.
5. The Admin can attach one PDF up to 8 MiB per open visit through the existing private R2 configuration.
   Save the PDF before closing. A reopened visit retains its file. The next cycle starts without a file.
   SQL audit records document metadata. PostgreSQL backups do not include R2 object contents.
   A network failure during a write may leave an unlinked object. Check the visit before retrying.
6. Before first use, disable the flag, then run pgadmin/107_system_pp.down.sql if needed
   and verify with 105. The downgrade refuses to run when any system package exists.
   Disabling the flag hides these tasks, so first account for live work.

For Natural Gas create the central station location, approve its link to U-SYS-004,
and register its area. Confirm the three areas with 106_gas.infrastructure.sql.
Do not recreate the current Production order manually. Its six SAFETY steps form one
95-minute visit. Preserve the existing history and December attachment during cutover.

## 7.5.3 · Χρόνος εκτέλεσης και αναίρεση προληπτικής

Με πρόσφατο backup, στο pgAdmin ανοίγουμε το ASTIR CMMS - PROD NEW στην astircmms με Auto-commit ON.
Εκτελούμε ολόκληρο το [104_execution.up.sql](pgadmin/104_execution.up.sql) και έπειτα το
[105_execution.verify.sql](pgadmin/105_execution.verify.sql). Προχωράμε σε deploy μόνο με 45 OK.
Δεν χρειάζεται νέα μεταβλητή περιβάλλοντος. Για επιστροφή επαναφέρουμε πρώτα την εφαρμογή,
έπειτα το [104_execution.down.sql](pgadmin/104_execution.down.sql) και ελέγχουμε το 092_assign.verify.sql.
Η επιστροφή αλλάζει μόνο τις συναρτήσεις και διατηρεί τις καταχωρήσεις και το audit.

Το Done σε Planned και PM/PP προτείνει την τρέχουσα ώρα. Η χειροκίνητη ώρα είναι ώρα Ελλάδας.
Ο Technician ολοκληρώνει μόνο δικές του αναθέσεις, με όριο 168 ωρών που ισχύει και για τη λήξη εργασίας BD.
Ο Admin και ο Planner δεν έχουν αυτό το όριο. Ο χρόνος καταχώρησης παραμένει στο audit_events.occurred_at.
Στα ωριαία πλάνα μετράμε από την τελευταία πραγματική εκτέλεση με 120 ώρες ανά εβδομάδα.
Η ημερολογιακή PM διατηρεί την αρχική αφετηρία και το ημερολογιακό PP ακολουθεί την τελευταία εκτέλεση.

Στο Ιστορικό PP / PM το Undo απαιτεί αιτία και αμετάβλητο επόμενο κύκλο. Το PM ανοίγει ξανά για Admin ή Planner.
Στο κλειστό PP ο Admin επαναφέρει πρώτα την επίσκεψη με όλες τις εκτελέσεις και μετά αναιρεί το επιθυμητό βήμα.
Το audit διατηρεί το πλήρες στιγμιότυπο της επίσκεψης και την αιτία επαναφοράς.

## 7.5.1 και 7.5.2 · Αεροφυλάκια και φίλτρανση

Τα 097–099 έχουν ήδη εκτελεστεί στην αρχική εγκατάσταση. Το 097 ελέγχει τις
εργασίες του ID 28. Το 098 δημιούργησε δύο δοχεία με προσωρινά αναγνωριστικά
AIR-REC-01 και AIR-REC-02. Το 099 επιβεβαίωσε τους κωδικούς και τα UUID που
ελέγχει το 100. Δεν επαναλαμβάνουμε τη δημιουργία.

1. Πριν από το 100 ελέγχουμε το 096 για έξι OK, πρόσφατο backup και deploy
   του backend και του frontend της 7.5.2. Δεν χρειάζεται αλλαγή ENV.
2. Όταν δεν γίνονται καταχωρίσεις στο ID 28, εκτελούμε το πλήρες
   `pgadmin/100_air_lines.up.sql` σε νέο Query Tool του PROD NEW με Auto-commit ON.
   Το DO απενεργοποιεί το ID 28 και επισημαίνει ως διαγραμμένες μόνο τις
   2505, 2506, 2507. Διατηρεί τις εκτελέσεις και την επίσκεψη 21 στο Production.
   Οι περιοχές περιγράφουν τη διαδρομή κάθε γραμμής στο πεδίο bounds.
   Η τοποθέτηση των τεσσάρων μηχανημάτων στο μητρώο δεν αλλάζει.
3. Πριν από αναθέσεις ή εκτελέσεις, ελέγχουμε χωριστά
   `101_air_lines.production.sql` στο PROD NEW (OK, 3, 0) και
   `101_air_lines.infrastructure.sql` στο INFRASTRUCTURE (τρία OK).
   Σταματάμε σε ERROR ή REVIEW.
4. Στο Αεροστάσιο ελέγχουμε τα δύο PP για τις 25/07/2027. Το αρχικό
   cycle_due_date 25/06/2027 αποθηκεύεται ως production_cycle_due στα βήματα.
   Η κοινή PM έχει προθεσμία 22/01/2027 και συχνότητα 480 ωρών.
   Ο Admin βλέπει το κοινό ιστορικό του #28 από το Unified History της
   κοινής εξυδάτωσης. Δεν αντιγράφονται εκτελέσεις στα δύο δοχεία.

Για αναίρεση της 7.5.2 μόνο, το `100_air_lines.down.sql` στο PROD NEW
επαναφέρει το #28 και τις τρεις εργασίες, αφαιρεί τα αχρησιμοποίητα πλάνα
και αρχειοθετεί τις τρεις περιοχές. Σταματά αν έχουν αλλάξει τα πλάνα ή
οι περιοχές. Τα δοχεία παραμένουν. Το ίδιο batch δεν εφαρμόζεται δεύτερη φορά.

## 7.5 · AIR STATION στο Utilities

1. Μετά τα επιτυχή 094, κρατάμε πρόσφατο backup και κάνουμε deploy το backend.
   Δεν απαιτείται νέο ENV. Οι έλεγχοι ενεργού εξοπλισμού στις διαδρομές δημιουργίας
   εργασιών και ανάθεσης PP ισχύουν για όλα τα ανενεργά Production assets.
   Το Add Asset προστατεύει ειδικά τους πέντε συνδυασμούς ID και SN του 095.
2. Όταν δεν καταχωρούνται εργασίες στα πέντε μηχανήματα, στο ASTIR CMMS - PROD NEW
   ανοίγουμε νέο Query Tool στην astircmms με Auto-commit ON. Εκτελούμε ολόκληρο
   το `pgadmin/095_air_retire.up.sql` μία φορά. Το DO ελέγχει τις 42 εργασίες,
   τα 18 PM και 5 PP, την αντιστοίχιση και τις εκκρεμότητες. Αλλάζει μόνο
   το active στα public.assets 1, 2, 3, 27, 33 και καταγράφει πέντε συμβάντα AIR-095.
   Σε σφάλμα σταματάμε. Ελέγχουμε το μήνυμα πριν από νέα προσπάθεια.
3. Στην ίδια σύνδεση εκτελούμε χωριστά το `pgadmin/096_air_retire.verify.sql`.
   Αναμένουμε έξι OK, με active=true μόνο στο ID 28 από τα έξι. Σε REVIEW
   σταματάμε για έλεγχο. Ανανεώνουμε το CMMS. Στο Production παραμένουν τα
   Αεροφυλάκια. Στο Utilities ελέγχουμε Preventive και Unified History.
4. Για αναίρεση της 7.5 μόνο, στην ίδια βάση και σύνδεση εκτελούμε χωριστά
   το `pgadmin/095_air_retire.down.sql`. Ελέγχει τις εγγραφές και το audit
   πριν επανενεργοποιήσει τα πέντε assets. Οι εργασίες μένουν στο Utilities.
   Το 096 ελέγχει την κατάσταση μετά το up. Μετά το down τα πέντε μηχανήματα
   πρέπει να έχουν active=true. Για επανάληψη μετά από undo απαιτείται νέος
   έλεγχος, καθώς το ίδιο batch δεν εφαρμόζεται δεύτερη φορά.

## 7.4.3 · AIR STATION και αναθέσεις PM / PP

Το 093 αφορά αποκλειστικά τις 33 εγκεκριμένες εργασίες των Production IDs
1, 2, 27, 33. Το 3 μεταφέρθηκε με το 087. Το 28 παραμένει στο Production.
Οι καταχωρίσεις εξοπλισμού, τα παλιά πακέτα, οι επισκέψεις και τα αρχεία
παραμένουν στο Production. Αποφεύγουμε νέα ανάθεση των ίδιων πακέτων στη Library.

1. Με πρόσφατο backup, deploy του API/UI και ανανέωση του CMMS, ανοίγουμε νέο
   Query Tool με Auto-commit ON στο astircmms. Τα SQL εκτελούνται χωριστά από
   το pgadmin. Σε ERROR ή REVIEW σταματάμε, χωρίς αλλαγή των ελέγχων.
2. PROD NEW → `091_assign.up.sql` και `092_assign.verify.sql` (43 OK).
   Χρησιμοποιούνται οι υπάρχουσες ρυθμίσεις UTILITIES_UNIFIED_TASKS,
   UTILITIES_TEAM_READ, UTILITIES_PLANNER_TASK_WRITES και UTILITIES_TECHNICIAN_DONE.
   Ο Admin και ο εξουσιοδοτημένος Planner επιλέγουν ενεργό τεχνικό ή συνεργείο
   καταχωρημένο στο μητρώο τεχνικών. Η ανάθεση πακέτου αντικαθιστά όλες τις
   εκκρεμείς αναθέσεις του. Έπειτα ορίζονται τυχόν εξαιρέσεις ανά βήμα.
   Οι αναθέσεις διατηρούνται στους επόμενους κύκλους μέχρι αλλαγή ή αφαίρεση.
   Ο Technician βλέπει μόνο δικά του βήματα και κάνει Done. Ο Admin κλείνει το PP.
3. Όταν δεν εκτελούνται εργασίες στα τέσσερα μηχανήματα, PROD NEW →
   `093_air.up.sql` μία φορά. Το DO επανελέγχει τις ταυτότητες, τις προθεσμίες
   και την κατάσταση εργασιών και προορισμού μέσα στην ίδια συναλλαγή.
   Οι εργασίες Production επισημαίνονται με deleted_at. Διατηρούνται οι χρόνοι
   των βημάτων, μαζί με τα 5,631 δευτερόλεπτα στα PP18/19, και οι δύο επισημάνσεις
   QUALITY. Το πρώτο βήμα PP17 παίρνει το διορθωμένο template μετά το κλείσιμο.
4. Πριν από ανάθεση ή Done στα νέα πλάνα τρέχουμε `094_air_production.sql`
   στο PROD NEW και `094_air_infrastructure.sql` με τον inspector. Αναμένουμε
   5 OK σε κάθε έλεγχο, 18 PM και 5 PP συνολικά μαζί με το U-M-001.
   Ελέγχουμε την κοινή λίστα με ανανέωση και καθαρά φίλτρα. Το PP μετρά ως
   ένα πλάνο για Admin/Planner. Ο Technician βλέπει κάθε δικό του βήμα χωριστά.
5. Για άμεση αναίρεση μόνο της νέας παρτίδας υπάρχει το `093_air.down.sql`
   στο PROD NEW. Αρνείται αλλαγμένα πλάνα, εκτελέσεις ή αναθέσεις.
   Δεν επαναλαμβάνουμε το 093 μετά από αναίρεση. Το `091_assign.down.sql`
   αφορά αποκλειστικά την απόσυρση της λειτουργίας πριν τη χρήση.

## 7.4.2 · Ημερολογιακά PP και πιλοτική μεταφορά DSDX 243

Κάθε αρχείο εκτελείται ξεχωριστά σε νέο Query Tool / PROD NEW / astircmms
με auto-commit και πρόσφατο backup. Σε REVIEW ή σφάλμα σταματάμε.

1. Πρώτα deploy της συμβατής έκδοσης API/UI και ανανέωση των ανοικτών καρτελών.
   Δεν χρειάζεται νέα μεταβλητή περιβάλλοντος. Ελέγχουμε το
   `083_equipment_history.verify.sql` (41 OK).
2. Εκτελούμε `085_pp_completion.up.sql` και `086_pp_completion.verify.sql` (42 OK).
   Από το επόμενο κλείσιμο κάθε ημερολογιακού PP στα Utilities, η προθεσμία
   προκύπτει από την τελευταία εκτέλεση βήματος σε ώρα Αθήνας συν τους μήνες
   του πακέτου. Οι υφιστάμενες προθεσμίες, το ιστορικό, οι ώρες και οι
   μεμονωμένες PM παραμένουν ως έχουν. Το `085_pp_completion.down.sql`
   αρνείται αναίρεση μετά από κλείσιμο με τον νέο κανόνα.
3. Σε χωριστό βήμα, με έγκριση για τις 9 συγκεκριμένες εργασίες και χωρίς
   εκτέλεση εργασιών στον DSDX 243, επαναλαμβάνουμε τους δύο ελέγχους 084.
   Το `087_dsdx243.up.sql` επανελέγχει εντός συναλλαγής, σημαίνει τις 9
   εργασίες στο public.maintenance_tasks μέσω deleted_at και δημιουργεί
   4 PM και 1 PP στα Utilities. Κρατά τις αρχικές εγγραφές, εκτελέσεις,
   συνδέσεις, ανάθεση 13 και επίσκεψη 11 στο Production. Δεν ολοκληρώνουμε
   ούτε αναδημιουργούμε το πακέτο στο Production. Η ανάθεση μπορεί ακόμη να
   εμφανίζεται στη Library. Το μηχάνημα παραμένει στο Production έως την 7.5.
4. Πριν από Done, ανανεώνουμε Tasks και τις δύο καρτέλες του μηχανήματος.
   Ελέγχουμε ότι οι 9 αρχικές εργασίες έφυγαν από τις ενεργές, τα 4 PM
   και το PP εμφανίζονται μόνο μία φορά στα Utilities, με 5 βήματα από
   08:00 έως 10:30 στις 13/11/2027. Το Unified History πρέπει να δείχνει
   18 εκτελέσεις, 3 βλάβες και 1 ολοκληρωμένη επίσκεψη Production.
5. Αν χρειαστεί άμεση αναίρεση της μεταφοράς, το `087_dsdx243.down.sql`
   επαναφέρει τις 9 εγγραφές και αφαιρεί μόνο τα 5 αμετάβλητα πλάνα.
   Διατηρεί το audit και την αρίθμηση. Αν αλλάξει ο εξοπλισμός ή γίνει
   εκτέλεση, απαιτείται έλεγχος και δεν παρακάμπτουμε την προστασία.
   Επαληθεύουμε ξανά με τα 084. Μετά από αναίρεση δεν επανατρέχουμε το 087.

## 7.4.1 · Προέλεγχος μεταφοράς DSDX 243

Τα δύο αρχεία του φακέλου pgadmin περιέχουν μόνο SELECT. Τρέχουν σε χωριστές
συνδέσεις στο astircmms. Τα αποτελέσματα είναι στιγμιότυπα και δεν κλειδώνουν
την κατάσταση των εργασιών για μεταγενέστερη μεταφορά.

1. PROD NEW → `084_dsdx243_preview.sql`. Αναμένουμε 5 OK, τέσσερα PM
   (480, 720, 1440, 1440 ώρες) και ένα ετήσιο PP με πέντε βήματα.
   Το PP-11 στο source_key αναφέρεται στην επίσκεψη 11 του πακέτου 16.
   Σύνολο 200 λεπτά. Σε REVIEW ελέγχουμε τη στήλη problems.
2. INFRASTRUCTURE με inspector → `084_dsdx243_target.sql`. Αναμένουμε 5 OK
   για U-M-001, SN 1697, Production ID 3 και την εγκεκριμένη τοποθεσία.

Ακόμη και με 5 + 5 OK η ενεργή πηγή παραμένει το Production. Δεν εκτελούμε
χειροκίνητα CREATE από το preview. Πριν τη μεταφορά ελέγχουμε τα source_details
για ώρες Αθήνας, section/unit, impact, σημειώσεις και συνημμένα. Η ημερομηνία
ενός πλάνου Utilities δεν αποθηκεύει την ώρα ανά βήμα. Ο ετήσιος κύκλος του
Production βασίζεται στην ολοκλήρωση, ενώ το Utilities χρησιμοποιεί επέτειο.
Απαιτείται επανέλεγχος στην ίδια συναλλαγή με την αλλαγή ενεργής πηγής.

## 7.3 · Unified History

Το ορόσημο έναρξης του νέου CMMS είναι η πλήρης μετάβαση AIR STATION και Φυσικού Αερίου.
Στην 7.3 οι υφιστάμενες εργασίες και οι κύκλοι PM/PP συνεχίζονται στο Production.
Δεν αντιγράφουμε ιστορικό και δεν δημιουργούμε δεύτερο πρόγραμμα. Το ID 28
(πολλαπλά αεροφυλάκια) μένει εκτός μέχρι την ταυτοποίηση των δοχείων.

1. Με πρόσφατο backup, στο pgAdmin / PROD NEW / astircmms τρέχουμε χωριστά από τον φάκελο pgadmin
   το `077_asset_links.verify.sql` (40 OK), το `082_equipment_history.up.sql` μία φορά και
   το `083_equipment_history.verify.sql` (41 OK). Σταματάμε σε REVIEW ή σφάλμα.
2. Μετά την επαλήθευση κάνουμε deploy τον κώδικα και ενεργοποιούμε
   `UTILITIES_EQUIPMENT_HISTORY=true` στο backend με τις υφιστάμενες λειτουργίες
   profiles, planned, preventive και breakdowns ενεργές. Νέα σύνδεση ως Admin.
3. Utilities → Compressed Air → Equipment → View → Unified History.
   Ελέγχουμε τα U-M-001 έως U-M-005. Η αρχική απογραφή του U-M-001 είχε
   18 εκτελέσεις, 3 βλάβες και 1 κλειστή επίσκεψη PP στο Production.
   Τα σύνολα ανά καρτέλα περιλαμβάνουν και τις αντίστοιχες εγγραφές Utilities.
   Τα KPI αφορούν μόνο το Production. Για τα συνημμένα της επίσκεψης εμφανίζεται το πλήθος.
4. Για απόσυρση απενεργοποιούμε τη ρύθμιση και κάνουμε redeploy. Για πλήρη αναίρεση
   της SQL στην έκδοση 7.3 εκτελούμε `082_equipment_history.down.sql` και μετά
   `077_asset_links.verify.sql` (40 OK). Οι αντιστοιχίσεις διατηρούνται.

Το GET `/api/utilities/systems/:code/assets/:asset/equipment-history` χρησιμοποιεί
την προβολή `infrastructure.utility_history_links` μόνο για ενεργές αντιστοιχίσεις STAGED.
Το Production ID προέρχεται από τον server. Η ανάγνωση του public γίνεται από τη σύνδεση
CMMS αφού ελεγχθούν ο κωδικός, το μοντέλο και η μοναδικότητα του serial.

## 7.2 · Πιλοτική αντιστοίχιση DSDX 243

Το στάδιο STAGED καταγράφει μόνο την ταυτότητα του εξοπλισμού. Το Production
παραμένει υπεύθυνο για τον προγραμματισμό, τις εκτελέσεις, το ιστορικό και
τα KPI. Οι οθόνες δεν διαβάζουν ακόμη την αντιστοίχιση. Δεν δημιουργούμε
δεύτερο πρόγραμμα στο U-M-001. Οι έλεγχοι αφορούν την απογραφή της 28/12/2026.

Στον φάκελο pgadmin εκτελούμε κάθε αρχείο χωριστά. Σταματάμε σε REVIEW ή
σφάλμα και επανελέγχουμε τις αλλαγές, χωρίς να πειράξουμε πραγματικές εργασίες.

1. PROD NEW → `075_dsdx243_production.sql` (6 OK). INFRASTRUCTURE με inspector
   → `075_dsdx243_inspector.sql` (3 OK). Και οι δύο έλεγχοι είναι μόνο ανάγνωσης.
2. Μόνο μετά από έγκριση, επιβεβαίωση φυσικού εξοπλισμού και πρόσφατου backup,
   σε ήσυχη περίοδο με Auto-commit ON, PROD NEW → `076_dsdx243.up.sql`.
   Η εντολή ελέγχει και την 074, δημιουργεί τον πίνακα production_asset_links
   στο infrastructure, μία εγγραφή και ένα audit event. Το εσωτερικό FK
   ενδέχεται να καθυστερήσει προσωρινά εγγραφές στο infrastructure.assets.
3. PROD NEW → `077_asset_links.verify.sql` (40 OK). INFRASTRUCTURE με inspector
   → `078_dsdx243.verify.sql` (4 OK). Το 077 αντικαθιστά το 074 μετά την εγκατάσταση.
4. Μόνο με χωριστή έγκριση αναίρεσης πριν τη μετάβαση, PROD NEW →
   `076_dsdx243.down.sql`. Αφαιρεί τον πίνακα μόνο για τη μοναδική αρχική
   αντιστοίχιση και κρατά το audit. Επανέλεγχος με 074 (39 OK).

Η αντιστοίχιση δεν συγχρονίζει δεδομένα. Πριν από κάθε μελλοντική ενεργοποίηση
απαιτείται νέα σύγκριση των εργασιών, των συνημμένων, των χρόνων και των KPI.
Οι επιμέρους ώρες του PP και οι ακριβείς χρονικές σημάνσεις των PM δεν
αναπαρίστανται πλήρως στα πεδία ημερομηνίας του Utilities.

## 7.1 · Συχνότητες PM και PP

Η παραγωγή υπολογίζει ημερολογιακές ημέρες με στρογγυλοποίηση του
`frequency_hours × 7 / 120`. Στα Utilities η ίδια μετατροπή εφαρμόζεται στην τοπική
ημερομηνία Ελλάδας του Done (PM) ή του κλεισίματος της επίσκεψης (PP).
Δεν διαβάζεται ωρομετρητής. Η προθεσμία αποθηκεύεται ως ημερομηνία.
Για 1–8 ώρες η στρογγυλοποίηση δίνει μηδέν ημέρες και η φόρμα προειδοποιεί.
Οι ημερολογιακές περίοδοι παραμένουν σταθερές από τον πρώτο κύκλο.
Το CREATE δέχεται είτε θετικό ακέραιο `frequency_hours` είτε `months` από 1 έως 120.
Η επιλογή ετών στέλνει πολλαπλάσια των 12 μηνών.

Με επιβεβαιωμένο backup και σε ήσυχη περίοδο, στη σύνδεση PROD NEW:

1. Εκτέλεσε το `pgadmin/072_breakdown_time.verify.sql` και έλεγξε 36 OK.
2. Εκτέλεσε μόνο το `pgadmin/073_frequency.up.sql` με Auto-commit. Η αλλαγή
   χρειάζεται προσωρινά αποκλειστικά κλειδώματα στους πίνακες προληπτικής
   των Utilities. Αν αποτύχει, έλεγξε το σφάλμα πριν δοκιμάσεις ξανά.
3. Εκτέλεσε το `pgadmin/074_frequency.verify.sql` και έλεγξε 39 OK πριν το deploy.
4. Μετά το deploy έλεγξε την προεπισκόπηση 480 h και 6 μηνών χωρίς αποθήκευση.

Το `073_frequency.down.sql` επιτρέπεται μόνο πριν από την πρώτη ωριαία εγγραφή.
Μετά την καταχώριση ωριαίου πλάνου διατήρησε συμβατό UI και API.
Η αναβάθμιση δεν μεταφέρει εξοπλισμό ή εργασίες από το Production.

## 6.5.6 · Ολοκλήρωση από Technician

Με ενεργή την κοινή λίστα και το `UTILITIES_TEAM_READ=true`, η επιλογή
`UTILITIES_TECHNICIAN_DONE=true` ενεργοποιεί το Done στον Technician μετά από deploy
και νέα σύνδεση. Απουσία της ρύθμισης ή τιμή `false` διατηρεί τη λειτουργία ανάγνωσης.
Δεν απαιτούνται νέα grants ή αλλαγές στη βάση με εγκατεστημένο το 071.

Στα Tasks → Utilities → View ο τεχνικός εκτυπώνει το WO και καταχωρεί πραγματικά
λεπτά και σχόλια για δική του Planned ή διάστημα και υποχρεωτικό σχόλιο για
δική του αποκατάσταση σε βλάβη IN_PROGRESS. Το Done αφορά μόνο την εργασία.
Ο server ελέγχει ξανά ανάθεση και έκδοση. Στο History εμφανίζεται η εκτέλεση.
PM και PP δεν έχουν ατομικές αναθέσεις. Τα δικαιώματα Planner παραμένουν ανεξάρτητα.

Για έλεγχο πριν από μελλοντική αντιστοίχιση εξοπλισμού χρησιμοποίησε τα δύο
SELECT του `checks/asset_mapping_readonly.sql` χωριστά στις αντίστοιχες συνδέσεις.

## 6.5.5a · Μία προβολή Tasks ανά ρόλο

Η ρύθμιση `UTILITIES_UNIFIED_DEFAULT_ROLES` επιλέγει την αρχική προβολή κατά το login. Προϋποθέτει ενεργό `UTILITIES_UNIFIED_TASKS=true` και, για Planner και Technician, `UTILITIES_TEAM_READ=true`. Δεν δίνει δικαιώματα εγγραφής. Το `UTILITIES_PLANNER_TASK_WRITES` παραμένει ανεξάρτητο.

| Τιμή | Τι εμφανίζεται |
| --- | --- |
| Κενή ή απούσα | Η συμπεριφορά της 6.5.4 με τον διακόπτη για τους δικαιούχους |
| `admin` | Μία προβολή μόνο για Admin |
| `admin,planner,technician` | Μία προβολή και για τους τρεις ρόλους που έχουν πρόσβαση |

Μετά την αλλαγή κάνε deploy, ανανέωση της σελίδας και νέο login. Έλεγξε το Tasks σε Dark και Modern. Η εφαρμογή φορτώνει τα Utilities όταν ανοίγει το Tasks. Ο Planner και ο Technician διατηρούν το κουμπί δημιουργίας Production όπου υπήρχε. Το φίλτρο Production δείχνει την παραγωγή. Το φίλτρο Utilities διατηρεί τους περιορισμούς της 6.5.4.

Αν η ανάγνωση αποτύχει προσωρινά, εμφανίζεται προειδοποίηση και παραμένει διαθέσιμο το Production. Αν η συνεδρία δεν ισχύει πια, επανέρχεται η αρχική οθόνη Production με ειδοποίηση για νέα σύνδεση.

Για επιστροφή στην 6.5.4 αφαίρεσε τη μεταβλητή επιλογής ρόλων. Για αποκλειστικά την αρχική οθόνη Production απενεργοποίησε το `UTILITIES_UNIFIED_TASKS`. Και στις δύο περιπτώσεις κάνε deploy και νέο login. Δεν απαιτείται αλλαγή βάσης.

## 6.5.4 · Έλεγχος πρόσβασης στις εργασίες

### Production

Η καταγραφή αφορά τα κουμπιά που ελέγχθηκαν στον κώδικα. Η εμφάνιση ενός κουμπιού από μόνη της δεν αποδεικνύει εξουσιοδότηση από τον server.

| Ενέργεια | Συμπεριφορά που βρέθηκε |
| --- | --- |
| Tasks, History, New Task | Η κανονική οθόνη περιλαμβάνει Admin, Planner και Technician. Το New Task ανοίγει χωρίς ρητό έλεγχο ρόλου στον συγκεκριμένο χειριστή. |
| Done | Η καρτέλα εργασίας εμφανίζει Done για μη ολοκληρωμένη εργασία. |
| Edit και Delete | Η canEditTask ελέγχει Planned, ημερομηνία και απουσία προληπτικής συντήρησης. Δεν ελέγχει ρόλο. Η διαγραφή έχει πρόσθετους περιορισμούς κατάστασης στον server. |
| Follow-up | Η καρτέλα περιορίζει την ενέργεια σε Admin και Planner για επιλέξιμες εργασίες. |
| Undo | Η undoExecution ελέγχει Admin ή Planner. Οι καρτέλες πακέτων έχουν χωριστούς ελέγχους. |
| Bulk Done | Παραμένει στο Asset View για επιλέξιμες εργασίες του ίδιου μηχανήματος. |

Πριν από την καθολική μετάβαση, χρειάζεται απόφαση για New Task, Edit και Delete του Technician και χωριστή επαλήθευση εξουσιοδότησης των διαδρομών Production. Ο έλεγχος της 6.5.4 δεν αλλάζει τις λειτουργίες Production.

Κώδικας αναφοράς — `frontend/js/features/auth.js`, `frontend/js/features/tasks.js`, `frontend/app.js`, `backend/index.js`.

### Utilities

Το login-v2 αναγνωρίζει το supervisor ως planner. Η σύνδεση χρησιμοποιεί κωδικό ανά ρόλο. Η ταυτότητα του επιλεγμένου τεχνικού δεν επιβεβαιώνεται με προσωπικό κωδικό. Αυτό πρέπει να ληφθεί υπόψη πριν δοθεί δυνατότητα υπογραφής ολοκλήρωσης εργασίας.

Οι ρόλοι της εφαρμογής είναι ανεξάρτητοι από τους ρόλους της PostgreSQL. Οι αναγνώσεις Utilities χρησιμοποιούν τον υφιστάμενο reader. Δεν χρειάζεται αλλαγή δικαιωμάτων βάσης.

### Πιλοτική πρόσβαση στο Unified Tasks

Η πρόσβαση της ομάδας είναι κλειστή από προεπιλογή. Με ενεργό το Unified Tasks, όρισε `UTILITIES_TEAM_READ=true`, κάνε deploy και νέο login. Η είσοδος είναι **Tasks → Unified Tasks**. Οι ρυθμίσεις Dark και Modern χρησιμοποιούν τους ίδιους κανόνες.

| Ρόλος | Utilities σε Tasks, History, KPI και εκτύπωση | Αλλαγές Utilities |
| --- | --- | --- |
| Admin | Όλες οι διαθέσιμες εγγραφές | Υφιστάμενες ενέργειες |
| Planner / Supervisor | Όλες οι διαθέσιμες εργασίες | Μόνο με ενεργό το UTILITIES_PLANNER_TASK_WRITES |
| Technician | Μόνο οι αναθέσεις στο ID της συνδεδεμένης εγγραφής τεχνικού | Καμία |
| Manager / Shift Foreman | Χωρίς νέα πρόσβαση | Καμία |

Ο server επαληθεύει τον ενεργό ρόλο σε κάθε αίτημα. Με ενεργό μόνο το UTILITIES_TEAM_READ η ομάδα έχει πρόσβαση μόνο στο GET του workspace.

Για τις ενέργειες Planner / Supervisor ενεργοποίησε επιπλέον το `UTILITIES_PLANNER_TASK_WRITES=true` και κάνε deploy και νέο login. Το δικαίωμα περιορίζεται στις διαδρομές εργασιών και στη λίστα ενεργών τεχνικών που χρειάζονται οι φόρμες.

| Εργασία Utilities | Ενέργειες Planner |
| --- | --- |
| Planned | Edit και Done στις ανοικτές, Undo από το History |
| PM / PP | Done και Undo μόνο για βήματα ανοικτού κύκλου. Το Done σε μεμονωμένη PM κλείνει αυτόματα τον κύκλο. |
| Breakdown | Done σε εκκρεμή εργασία αποκατάστασης βλάβης σε εξέλιξη |

Δημιουργία, διαγραφή, κλείσιμο επίσκεψης PP, αλλαγές κατάστασης βλάβης και μητρώο παραμένουν στον Admin. Για επιστροφή του Planner σε ανάγνωση απενεργοποίησε μόνο το UTILITIES_PLANNER_TASK_WRITES και κάνε deploy και νέο login.

 Το Production διατηρεί τη δική του ορατότητα. Για έλεγχο του προσωπικού συνόλου Utilities επίλεξε το φίλτρο Utilities.

- Στις Planned η ανάθεση προκύπτει από το assignee, ακόμη κι αν η εκτέλεση έγινε από άλλον.
- Σε BD μετρά κάθε επιμέρους εργασία με ρητή ανάθεση στο person. Μια ιστορική καταχώριση χωρίς ανάθεση εξαιρείται.
- Οι ανοικτές PM/PP και το ιστορικό τους δεν διαθέτουν ανάθεση. Παραμένουν ορατά σε Admin και Planner.
- Για δοκιμή χρησιμοποίησε δύο τεχνικούς με διαφορετικές αναθέσεις και έλεγξε λίστα, Completed, History και Print μετά από κάθε αλλαγή χρήστη. Επιβεβαίωσε ότι ο Planner βλέπει και τις μη ανατεθειμένες.
- Για επιστροφή αφαίρεσε το `UTILITIES_TEAM_READ` ή όρισέ το σε `false`, κάνε deploy και νέο login. Το Admin pilot παραμένει ενεργό.

## Unified Tasks pilot (6.5.1)

After the [6.4.2 breakdown upgrade](pgadmin/Breakdowns.md), keep the existing Planned, Preventive and Breakdown features enabled. Set `UTILITIES_UNIFIED_TASKS=true`, deploy, refresh and sign in again as Admin. Open **Tasks → Unified Tasks**. The pilot itself adds no migration or grants.

The original Production screen remains the default. **← Production Tasks** returns to it with its filters intact. To disable the pilot for everyone, unset the flag, redeploy and sign in again.

The Admin route `GET /api/utilities/workspace?history=0` reads current work from Utilities views. History uses `history=1` on demand. An open package counts as one visit. Closed visits contribute one execution per step. Breakdown rows represent individual recovery tasks. Only active Utilities targets are included. All changes go through the existing detail forms and routes.

Check both themes, source isolation, History, date reset and the Production fallback. With UTILITIES_TEAM_READ off, other roles should see only their existing screens. Do not use the combined counts for audits when a source reports a loading error.

Σχέδιο εγκατάστασης για το μητρώο Utilities. Δεν συνδέεται με τον υπάρχοντα server, δεν φορτώνεται κατά το startup και δεν απαιτεί αλλαγή του backend/package.json. Το Production παραμένει παγωμένο. Δεν υπάρχει έγκριση εκτέλεσης στο Render.

## Περιεχόμενο

| Αρχείο | Χρήση |
|---|---|
| migrations/001_registry.up.sql | Συναλλαγή για νέο schema, πέντε πίνακες, περιορισμούς, ακολουθίες και καταγραφή αλλαγών |
| migrations/001_registry.down.sql | Αναίρεση μόνο της κενής αρχικής εγκατάστασης |
| tests/registry.cjs | Δοκιμή σε νέα PostgreSQL στη μνήμη μέσω PGlite. Το δοκιμαστικό public.assets υπάρχει αποκλειστικά εκεί. |

Δεν περιλαμβάνονται endpoints, UI, μετάπτωση, εργασίες, PP ή συνδέσεις με το παλιό μητρώο. Το SQL προορίζεται για εκτέλεση ολόκληρου αρχείου χωρίς εξωτερική συναλλαγή, με διακοπή στο πρώτο σφάλμα και rollback της αποτυχημένης συναλλαγής. Δεν υπάρχει αυτόματος runner.

## Κανόνες

- Η αρχική εγκατάσταση περιέχει μόνο τις κατηγορίες UTILITIES (ενεργή) και FACILITIES_FIRE (ανενεργή). Οι δύο αρχικές εγγραφές προηγούνται της καταγραφής αλλαγών. Δεν εισάγονται δοκιμαστικά συστήματα ή μηχανήματα.
- Τα systems ανήκουν σε κατηγορία. Τα locations είναι ανεξάρτητα. Το assets.category_id παράγεται από το σύστημα για τον έλεγχο της σχέσης περιοχής. Το application δεν πρέπει να το ορίζει.
- Οι τύποι AREA και EQUIPMENT έχουν κοινό UUID. Για AREA απαιτούνται όρια και για EQUIPMENT τύπος εξοπλισμού. Model και SN προαιρετικά. Κενό SN αποθηκεύεται ως NULL. Ο κωδικός και ο τύπος της καρτέλας παραμένουν σταθεροί.
- Η περιοχή είναι προαιρετική. Πρέπει να είναι AREA της ίδιας κατηγορίας και τοποθεσίας. Επιτρέπονται διαφορετικά συστήματα. Για αλλαγή θέσης περιοχής αποσυνδέονται πρώτα όλα τα μηχανήματα με ρητή ενέργεια, ακόμη και τα αρχειοθετημένα.
- Οι κωδικοί LOC-001, U-SYS-001, U-Z-001 και U-M-001 είναι παραδείγματα. Η αρίθμηση είναι ανεξάρτητη ανά είδος και κοινή για τους τομείς. Αποτυχημένες καταχωρίσεις μπορεί να αφήσουν κενά. Η εφαρμογή παραλείπει το πεδίο code στην εισαγωγή.
- Οι συγκρίσεις αγνοούν εξωτερικά κενά, πολλαπλά διαδοχικά κενά και διαφορές πεζών/κεφαλαίων σύμφωνα με το locale της βάσης. Δεν αφαιρούν τόνους. Η μοναδικότητα SN σε όλο το νέο μητρώο είναι συντηρητική επιλογή προς επιβεβαίωση πριν από πραγματική απογραφή. Δεν συγκρίνει εγγραφές του παλιού μητρώου.
- Αρχειοθέτηση από παιδιά προς γονείς και επαναφορά αντίστροφα. Οι πρόσθετες στήλες active_* και area_key υποστηρίζουν την ακεραιότητα με ξένα κλειδιά. Δεν διατίθενται ως πεδία εισαγωγής.
- Τα audit_events κρατούν προηγούμενη και επόμενη κατάσταση. Το infrastructure.actor_ref είναι ετικέτα ιχνηλασιμότητας. Στο μελλοντικό API θα ορίζεται τοπικά στη συναλλαγή από την επαληθευμένη ταυτότητα του server. Αν απουσιάζει, καταγράφεται το session_user. Δεν χρησιμοποιείται για έλεγχο πρόσβασης. Ο ιδιοκτήτης της βάσης μπορεί να αλλάξει τη δομή και δεν αποτελεί χρήστη εφαρμογής.

## Επανάληψη δοκιμής με PowerShell

Απαιτείται Node.js. Το παρακάτω δημιουργεί αποκλειστικά προσωρινές εξαρτήσεις εκτός έργου. Η δοκιμή δεν διαβάζει DATABASE_URL ή αρχεία περιβάλλοντος και δεν δέχεται διεύθυνση βάσης.

```powershell
$check = Join-Path $env:TEMP ([guid]::NewGuid())
$previousPath = $env:NODE_PATH
try {
    npm.cmd install --prefix $check --no-audit --no-fund --ignore-scripts @electric-sql/pglite@0.3.15
    if ($LASTEXITCODE) { throw 'Temporary dependency installation failed' }
    $env:NODE_PATH = Join-Path $check 'node_modules'
    node backend/infrastructure/tests/registry.cjs
    if ($LASTEXITCODE) { throw 'Registry tests failed' }
} finally {
    $env:NODE_PATH = $previousPath
}
```

## Έλεγχοι πριν από οποιαδήποτε εκτέλεση στην κοινή βάση

1. Με χωριστή έγκριση, επιβεβαίωση μόνο ανάγνωσης για έκδοση PostgreSQL, ιδιοκτήτες, υφιστάμενα schemas, locale, δικαιώματα, κληρονομημένους ρόλους, default privileges, event triggers και διαθέσιμους πόρους. Το schema infrastructure πρέπει να απουσιάζει.
2. Έλεγχος σε απομονωμένη κανονική PostgreSQL αντίστοιχης έκδοσης με ταυτόχρονες συναλλαγές, σφάλματα, ελληνικά ονόματα και τους πραγματικούς περιορισμούς ρόλων. Το PGlite δεν καλύπτει πολλαπλές συνδέσεις ή τη διαμόρφωση του Render.
3. Ανεξάρτητος ιδιοκτήτης για migrations. Περιορισμένος ρόλος εφαρμογής μόνο στο infrastructure, χωρίς δικαιώματα ιδιοκτήτη, μεταβολής κατηγοριών, εγγραφής στο audit_events, διαγραφής ή TRUNCATE. Χρειάζεται ξεχωριστό ελεγμένο σχέδιο δικαιωμάτων για συναρτήσεις, ακολουθίες και επιτρεπόμενες στήλες. Το 001 δεν δημιουργεί ρόλους, δεν εκχωρεί πρόσβαση στο API και δεν αλλάζει προνόμια υπαρχόντων αντικειμένων. Αν η απομόνωση απαιτεί αλλαγές στο Production, διακόπτουμε και επιλέγουμε χωριστό περιβάλλον.
4. Έλεγχος backup και δοκιμασμένης ανάκτησης πριν από νέα έγκριση για το συγκεκριμένο SQL. Η κοινή βάση μοιράζεται πόρους. Τα τοπικά όρια lock και statement δεν εγγυώνται αδιάλειπτη λειτουργία.

## Επαναφορά

Το down ελέγχει τη σήμανση έκδοσης, κλειδώνει τους πέντε πίνακες και σταματά αν έχουν αλλάξει οι αρχικές εγγραφές ή υπάρχουν δεδομένα ή γεγονότα. Αφαιρεί ρητά μόνο αντικείμενα του 001 με RESTRICT. Μη αναμενόμενο ανεξάρτητο αντικείμενο στο schema εμποδίζει την ολοκλήρωση της συναλλαγής. Δεν χρησιμοποιείται μετά από επόμενες migrations ή σε γεμάτο μητρώο. Σε τέτοια περίπτωση σταματάμε τη νέα υπηρεσία, διατηρούμε τις εγγραφές και σχεδιάζουμε διορθωτική αλλαγή. Δεν γίνεται επαναφορά ολόκληρης της κοινής βάσης.
