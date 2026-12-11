import Foundation
@main struct VerifyBankCSV {
    static func main() throws {
        let legacy = AtlasBankCSV.Sheet(name:"Opérations",rows:[
            ["Date","Commerçant","Dépense €","Entrée €","Détail","Notes personnelles","Catégorie retenue","Nature retenue"],
            ["12/04/2026","Café","","1,02","Terrasse","Garder","Courses","Variable"],
            ["12/04/2026","Café","","1,02","Terrasse","Second","Courses","Variable"]
        ])
        let bank=AtlasBankCSV.Sheet(name:"Banque",rows:[
            ["Date de comptabilisation","Libellé simplifié","Débit","Crédit","Libellé de l’opération","Référence"],
            ["2026-04-12","CAFE","","1,02","Terrasse","a-1"],
            ["2026-04-12","Café","","1,02","Terrasse","a-2"],
            ["2026-02-29","Impossible","3.00","","","."]
        ])
        let rules=AtlasBankCSV.Sheet(name:"Règles",rows:[
            ["Mot-clé","Catégorie","Nature","Catégories possibles"],
            ["café","Courses","Variable","Vacances"]
        ])
        let m=try AtlasBankCSV.parse([bank,legacy,rules])
        precondition(m.rows.count==2 && m.internalDuplicates==2 && m.warnings.count==1)
        precondition(m.rows[0].note=="Garder" && m.rows[0].reference=="a-1" && m.rows[0].amountCents==102)
        precondition(m.rows[1].note=="Second" && m.rows[1].reference=="a-2")
        precondition(m.rules.first?.keyword=="café" && m.categories==["Vacances"])
        precondition(AtlasBankCSV.isoDate("1",date1904:true)=="1904-01-02")
        precondition(AtlasBankCSV.isoDate("1",date1904:false)=="1899-12-31")
        print("Budget: legacy + raw, day codes, repetitions and previews verified.")
    }
}
