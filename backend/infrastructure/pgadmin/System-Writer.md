# Utilities 5.2 — Δημιουργία και επεξεργασία συστημάτων

Η εφαρμογή παραμένει μόνο για ανάγνωση αν δεν ενεργοποιηθούν οι εγγραφές. Ο Inspector είναι προσωπικός λογαριασμός ανάγνωσης για pgAdmin. Δεν χρησιμοποιείται ποτέ στο Render.

## Εγκατάσταση

1. Σε νέο Query Tool του PROD NEW (astircmms, Auto-commit ON), με πρόσφατο backup, αναμένονται 15 OK στο [054](054_inspector.verify.sql). Απαιτείται εγκατεστημένος Inspector. Όλα τα βήματα SQL γίνονται χειροκίνητα.
2. Εκτέλεσε μία φορά ολόκληρο το [055 up](055_system_writer.up.sql). Απαιτείται επιτυχές DO. Σε σφάλμα σταμάτησε. Το script εγκαθιστά μόνο τον ρόλο και τη συνάρτηση με τα αντίστοιχα δικαιώματα, χωρίς δοκιμαστικές εγγραφές.
3. Το [056](056_system_writer.verify.sql) αντικαθιστά το 054 όσο είναι εγκατεστημένο το 055. Αναμένονται 16 OK και writer_login false. Μετά τον έλεγχο, όρισε μοναδικό password για astir_utilities_writer και ενεργοποίησε μόνο το Can login στο pgAdmin. Επανέλαβε το 056 με αναμενόμενο writer_login true. Η ένδειξη αφορά το LOGIN, η πραγματική σύνδεση χρειάζεται ξεχωριστή δοκιμή.
4. Μετά την έγκριση του deploy, πρόσθεσε στο backend το UTILITIES_WRITER_DATABASE_URL με τον ίδιο host, port και database με το UTILITIES_DATABASE_URL, username astir_utilities_writer και το νέο URL-encoded password. Μην αντιγράψεις κωδικό στο Git, στο chat ή στα logs. Διατήρησε τα DATABASE_URL, UTILITIES_DATABASE_URL και UTILITIES_ENABLED. Ενεργοποίηση με UTILITIES_SYSTEM_WRITES=true και deploy. Το backend απαιτεί TLS με επαλήθευση πιστοποιητικού και δεν δέχεται παραμέτρους στο URL.
5. Νέα σύνδεση Admin. Άνοιξε Utilities και έλεγξε New System, Edit και Ακύρωση. Για δοκιμή εγγραφής χρησιμοποίησε μόνο εγκεκριμένο πραγματικό σύστημα. Δεν υπάρχει διαγραφή μέσω του API. Έλεγξε το ιστορικό με τον Inspector.

## Συμπεριφορά

Το GET /api/utilities/systems δίνει canManageSystems βάσει ρυθμίσεων, χωρίς δοκιμαστική εγγραφή. POST /api/utilities/systems και PATCH /api/utilities/systems/:code δέχονται name (1–160), description (έως 2000, κενό για καμία). Το PATCH χρειάζεται previous με name και description όπως διαβάστηκαν. Αλλαγμένη ή ανενεργή εγγραφή επιστρέφει 409. Το όνομα είναι μοναδικό στην κατηγορία, μαζί με αρχειοθετημένα συστήματα. Η αρίθμηση μπορεί να έχει κενά. Σε αβέβαιη απάντηση κάνε πρώτα ανανέωση.

Το API ελέγχει το ενεργό Admin session και συνθέτει το actor_ref από το technician ID. Ο λογαριασμός της βάσης είναι κοινός για το backend. Το actor_ref είναι ένδειξη της εφαρμογής και δεν αποδεικνύει προσωπική ταυτότητα. Το μυστικό του writer πρέπει να παραμένει μόνο στο backend.

## Επαναφορά

Απενεργοποίησε το UTILITIES_SYSTEM_WRITES και κάνε deploy για επιστροφή σε ανάγνωση. Αν εγκριθεί πλήρης αναίρεση, αφαίρεσε το URL του writer από το περιβάλλον, περίμενε να κλείσουν οι συνδέσεις του και έλεγξε το 056. Εκτέλεσε [055 down](055_system_writer.down.sql) από PROD NEW και επιβεβαίωσε 15 OK στο 054. Διατηρούνται τα συστήματα και το ιστορικό. Μην εκτελέσεις προηγούμενα down scripts.
