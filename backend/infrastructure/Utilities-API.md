# Utilities • Πρόσβαση στην απογραφή

## Τοπική προεπισκόπηση

Άνοιξε το [HTML](../../docs/audits/Utilities-Systems-Preview.html) από το repository. Χρησιμοποιεί τα ίδια τοπικά JS και CSS με την εφαρμογή και συνθετικές μετρήσεις. Με Close ή Esc επιστρέφεις στην επιλογή θέματος. Στο CMMS το Utilities ανοίγει διάλογο πάνω από την τρέχουσα οθόνη. Η αναζήτηση φιλτράρει τοπικά τις κάρτες. Τα σύνολα αφορούν όλα τα ενεργά συστήματα και οι τοποθεσίες μετριούνται διακριτά ανά σύστημα.

## Ενεργοποίηση σε χωριστά βήματα από τον διαχειριστή

1. Με διαθέσιμο backup, στο pgAdmin με τον αρχικό λογαριασμό στην astircmms, νέο Query Tool και Auto-commit ενεργό, επιβεβαίωσε 12 OK στο [021](pgadmin/021_registry.verify.sql). Προϋπόθεση είναι να έχει ολοκληρωθεί το 030 για τα πέντε συστήματα.
2. Μόνο μετά την έγκριση της αλλαγής δικαιωμάτων εκτέλεσε ολόκληρο το [040](pgadmin/040_reader.up.sql) μία φορά. Το DO δημιουργεί νέο ρόλο cluster astir_utilities_reader με NOLOGIN και όριο δύο συνδέσεων. Με προσωρινό SET του owner δημιουργεί το view infrastructure.utility_systems και δίνει στον reader USAGE στο schema και SELECT στο συγκεκριμένο view. Αφαιρεί το προσωρινό SET πριν ολοκληρωθεί. Τα δύο αρχικά roles διατηρούνται. Δεν δίνονται δικαιώματα εγγραφής ή απευθείας ανάγνωσης των πινάκων.
3. Εκτέλεσε το [041](pgadmin/041_reader.verify.sql). Ζητούμε 13 OK και reader_login false στη γραμμή του reader. Από εδώ χρησιμοποιούμε το 041 αντί του 021. Το 021 θα δείχνει REVIEW για τις δύο νέες παραχωρήσεις και οι παλαιότερες μεταβολές 020/030 έχουν σχεδιαστεί να σταματούν. Σε σφάλμα κράτησε το μήνυμα, χωρίς στοιχεία σύνδεσης, και σταμάτησε.
4. Με χωριστή έγκριση για LOGIN, στο pgAdmin άνοιξε Properties του astir_utilities_reader. Στο Definition όρισε μοναδικό ισχυρό password και στα Privileges ενεργοποίησε μόνο Can login. Μην προσθέσεις memberships ή δικαιώματα. Έλεγξε ξανά 041 με 13 OK και reader_login true. Ο ρόλος ισχύει σε όλο το cluster. Έλεγξε τυχόν άλλα databases και δικαιώματα PUBLIC πριν το LOGIN. Το 041 καλύπτει τη συγκεκριμένη βάση.
5. Συμπερίλαβε στο ίδιο deployment το backend/index.js, backend/infrastructure/utilities.js, frontend/index_v2.html, frontend/js/features/auth.js, frontend/js/features/utilities.js και frontend/css/utilities.css. Το backend εισάγει το module ακόμη και με κλειστό τον διακόπτη. Κράτησε το UTILITIES_ENABLED κλειστό για την πρώτη επιβεβαίωση του υπάρχοντος login.
6. Στα secrets του backend βάλε UTILITIES_DATABASE_URL με μορφή postgres://astir_utilities_reader:ENCODED_PASSWORD@HOST:5432/astircmms χωρίς query parameters. Χρησιμοποίησε το πλήρες hostname της ίδιας βάσης με έγκυρο TLS certificate. Μην αλλάξεις το DATABASE_URL. Δεν υπάρχει fallback σε αυτό για το view. Κωδικοποίησε τα ειδικά σύμβολα του password ως URL component. Μην αποθηκεύσεις το secret σε αρχείο, screenshot ή chat.
7. Θέσε UTILITIES_ENABLED=true και κάνε το εγκεκριμένο deploy. Έλεγξε με νέο Admin login και στα δύο θέματα. Αναμένονται πέντε συστήματα και αρχικά μηδενικές μετρήσεις. Έλεγξε ότι ο Technician δεν βλέπει την επιλογή και ότι το υπάρχον Production λειτουργεί κανονικά. Δεν υπάρχει αυτόματη ανανέωση στο παρασκήνιο.

## Συμπεριφορά και απενεργοποίηση

Ο Admin διατηρεί τη διαχείριση της απογραφής. Με ενεργά τα `UTILITIES_UNIFIED_TASKS` και `UTILITIES_TEAM_READ`, ο Planner έχει πρόσβαση μόνο για ανάγνωση στα ενεργά συστήματα και στις λίστες εξοπλισμού και περιοχών μέσω `GET /api/utilities/systems` και `GET /api/utilities/systems/:code/assets`. Ο Technician δεν έχει πρόσβαση στην απογραφή. Τα δικαιώματα εργασιών παραμένουν ανεξάρτητα. Ο server ελέγχει σε κάθε αίτημα ότι ο λογαριασμός παραμένει ενεργός, με την ίδια ιδιότητα χρήστη και τον ίδιο ρόλο.

### Συνεδρία Utilities μετά από κλείσιμο του Chrome ή deploy

1. Στο PROD NEW, βάση astircmms με Auto-commit ON, εκτέλεσε χωριστά τα `pgadmin/102_utilities_sessions.up.sql` και `pgadmin/103_utilities_sessions.verify.sql`. Το 102 δημιουργεί αποκλειστικά το schema cmms_auth με έναν πίνακα και ευρετήρια για τις συνεδρίες. Το 103 πρέπει να επιστρέψει μία γραμμή OK. Σε σφάλμα σταμάτησε πριν την ενεργοποίηση.
2. Κάνε deploy μαζί το backend και το frontend με `UTILITIES_PERSISTENT_SESSIONS=true`. Χρησιμοποίησε το CMMS από το ίδιο HTTPS origin με το API. Κάθε χρήστης κάνει μία φορά Logout και Login ανά προφίλ browser. Οι παλιές συνεδρίες στη μνήμη δεν μεταφέρονται.
3. Κλείσε τον browser, άνοιξε ξανά με το ίδιο προφίλ και έλεγξε Tasks → Utilities. Έλεγξε και μετά από restart. Σε κοινόχρηστο υπολογιστή απαιτείται Logout σε κάθε αλλαγή χρήστη.

Στη μόνιμη λειτουργία, το πεδίο utilitiesToken είναι αναγνωριστικό. Απαιτείται επιπλέον ανεξάρτητο τυχαίο μυστικό σε Secure, HttpOnly, SameSite=Strict cookie. Η PostgreSQL αποθηκεύει μόνο το αποτύπωμα του μυστικού. Το cookie έχει διάρκεια 365 ημερών με αυτόματη ανανέωση κατά τη χρήση, το πολύ μία φορά την ημέρα. Το DELETE /api/utilities/session ακυρώνει την τρέχουσα συνεδρία. Αν το αίτημα δεν φτάσει στον server, αφαιρείται το αναγνωριστικό τοπικά αλλά η εγγραφή μπορεί να παραμείνει μέχρι την επόμενη είσοδο ή τη λήξη. Διαγραφή δεδομένων browser, ιδιωτική περιήγηση ή παρατεταμένη αδράνεια ενδέχεται να απαιτήσουν νέα είσοδο.

Για επιστροφή στο προηγούμενο όριο μίας ώρας ανά καρτέλα όρισε `UTILITIES_PERSISTENT_SESSIONS=false`, κάνε deploy και νέο login. Οι αποθηκευμένες συνεδρίες δεν χρησιμοποιούνται σε αυτή τη λειτουργία. Για ρητή ανάκληση όλων των μόνιμων συνεδριών απαιτείται χωριστή διαχειριστική ενέργεια πριν την επανενεργοποίηση.

Για άμεση απενεργοποίηση της λειτουργίας στην επόμενη εκκίνηση όρισε UTILITIES_ENABLED=false και επανεκκίνησε το service με την εγκεκριμένη διαδικασία. Κάνε logout και login. Για διακοπή νέων συνδέσεων του reader απενεργοποίησε χωριστά το Can login. Οι ήδη ανοιχτές συνδέσεις πρέπει να κλείσουν. Το view και οι εγγραφές παραμένουν. Μη χρησιμοποιήσεις 020 down ή 030 archive.

## Τοπικές δοκιμές

Με προσωρινό NODE_PATH που διαθέτει @electric-sql/pglite 0.4.1, express 4 και puppeteer-core 24 και με εγκατεστημένο Chrome, εκτέλεσε από το root του έργου

```
node backend/infrastructure/pgadmin/build.cjs --check
node backend/infrastructure/tests/pgadmin.cjs
node backend/infrastructure/tests/api.cjs
node backend/infrastructure/tests/ui.cjs
```

Η δοκιμή SQL εκτελεί το πραγματικό SELECT σε βάση μνήμης. Η HTTP δοκιμή χρησιμοποιεί τοπικό Express και υποκατάστατα των δύο pools. Η δοκιμή Chrome χρησιμοποιεί το preview και συνθετικό περιβάλλον εισόδου. Δεν καλύπτουν πραγματική σύνδεση TLS, υπαρκτά credentials ή συνολική δοκιμή της live εφαρμογής.
