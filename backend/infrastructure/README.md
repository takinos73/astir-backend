# ASTIR CMMS · Infrastructure registry 001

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
