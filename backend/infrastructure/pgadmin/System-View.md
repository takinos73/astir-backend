# Utilities 5.1 • System View

Μόνο ανάγνωση για Admin. Το GET /api/utilities/systems παραμένει η επισκόπηση. Το GET /api/utilities/systems/:code/assets χρησιμοποιεί το ίδιο token και τον ίδιο Reader. Φορτώνει μόνο τα ενεργά μηχανήματα και τις περιοχές του επιλεγμένου συστήματος. Όταν και οι δύο μετρητές είναι μηδέν, η οθόνη δεν ζητά λίστα.

## Ενεργοποίηση από τον διαχειριστή

1. Επιβεβαίωσε διαθέσιμο πρόσφατο backup. Άνοιξε νέο Query Tool στο ASTIR CMMS - PROD NEW με Auto-commit ενεργό. Το 051 αφορά τη βάση astircmms με session_user astir_cmms_prod και current_user astircmms_user μετά την αλλαγή credentials.
2. Εκτέλεσε μόνο το [041](041_reader.verify.sql). Αν δεν υπάρχουν 13 OK και reader_login true, σταμάτησε πριν την εγκατάσταση.
3. Με ξεχωριστή έγκριση εκτέλεσε ολόκληρο το [051 up](051_system_view.up.sql). Η μία ατομική εντολή χρησιμοποιεί προσωρινό SET του owner, δημιουργεί το view infrastructure.utility_assets και παραχωρεί SELECT μόνο στο astir_utilities_reader. Αφαιρεί την προσωρινή παραχώρηση και επανελέγχει τα δικαιώματα. Δεν αλλάζει εγγραφές, πίνακες ή το infrastructure.utility_systems.
4. Έλεγξε το [052](052_system_view.verify.sql) για 14 OK. Με εγκατεστημένο το 051, το 052 αντικαθιστά το 041 επειδή το 041 επιτρέπει μόνο το αρχικό view. Σε αποτυχία ή άγνωστο αποτέλεσμα σταμάτησε και έλεγξε τα μηνύματα χωρίς στοιχεία σύνδεσης.
5. Με ξεχωριστή έγκριση για commit και push, στο deployment χρειάζονται backend/infrastructure/utilities.js, frontend/js/features/utilities.js και frontend/css/utilities.css. Οι μεταβλητές περιβάλλοντος παραμένουν ίδιες. Μετά το deploy κάνε νέα είσοδο Admin, έλεγξε ένα σύστημα, τις δύο καρτέλες, την επιστροφή και την εμφάνιση σε Dark και Modern. Το preview περιέχει ενδεικτικά δεδομένα εκτός της εφαρμογής.

## Επαναφορά

Για επιστροφή στην προηγούμενη οθόνη επανάφερε πρώτα το προηγούμενο build με τα τρέχοντα credentials. Μόνο με χωριστή έγκριση και αφού επαληθευτούν τα 14 OK, το [051 down](051_system_view.down.sql) αφαιρεί αποκλειστικά το νέο view με RESTRICT. Μετά την αναίρεση αναμένονται ξανά 13 OK στο 041. Δεν εκτελούμε παλιότερα scripts κατάργησης ή αρχειοθέτησης.
