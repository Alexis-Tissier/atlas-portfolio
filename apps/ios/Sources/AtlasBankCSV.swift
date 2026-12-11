import Foundation

struct AtlasBankCSV {
    struct Sheet {
        let name: String
        let rows: [[String]]
    }
    struct Row: Codable, Equatable {
        var date: String
        var merchant: String
        var amountCents: Int
        var detail = "", reference = "", bankCategory = "", bankSubcategory = "", bankType = ""
        var initialCategory = "", initialNature = "", categoryOverride = "", natureOverride = ""
        var note = "", counterparty = ""

        var fingerprint: [String] {
            [date, AtlasBankCSV.norm(merchant), String(amountCents), AtlasBankCSV.norm(detail)]
        }
        var referenceKey: [String]? {
            reference.isEmpty ? nil : [AtlasBankCSV.norm(reference), date, String(amountCents)]
        }
    }
    struct Rule: Codable, Equatable { let keyword: String; let category: String; let nature: String }
    struct Merchant: Codable, Equatable { let key: String; let category: String; let nature: String; let confidence: String }
    struct Preview {
        let rows: [Row]
        let rules: [Rule]
        let merchants: [Merchant]
        let categories: [String]
        let warnings: [String]
        let internalDuplicates: Int
    }
    private static let natures = Set(["Fixe","Variable","Épargne","Transfert","Revenu","Remboursement","Hors budget","À vérifier"])
    private static let bankHeaders = ["Date comptabilisation","Libellé simplifié","Débit","Crédit"]
    private static let bankAliases: [String:String] = [
        "DATE DE COMPTABILISATION":"DATE COMPTABILISATION","LIBELLE DE L'OPERATION":"LIBELLE OPERATION",
        "LIBELLE DE L’OPERATION":"LIBELLE OPERATION","TYPE D'OPERATION":"TYPE OPERATION",
        "TYPE D’OPERATION":"TYPE OPERATION","CATEGORIE":"CATEGORIE BANQUE",
        "SOUS CATEGORIE":"SOUS-CATEGORIE BANQUE","SOUS-CATEGORIE":"SOUS-CATEGORIE BANQUE",
        "SOUS CATEGORIE BANQUE":"SOUS-CATEGORIE BANQUE"
    ]
    static func norm(_ s: String) -> String {
        let plain = s.decomposedStringWithCanonicalMapping.unicodeScalars.filter{ !(0x0300...0x036f).contains($0.value) }
        return String(String.UnicodeScalarView(plain)).split(whereSeparator:{ token in
            token == "\u{feff}" || (token != "\u{85}" && token.isWhitespace)
        }).joined(separator:" ").uppercased()
    }
    private static func bank(_ field: String) -> String { bankAliases[norm(field)] ?? norm(field) }
    private static func locate(_ rows: [[String]], _ keys: [String], _ map: (String) -> String) -> Int? {
        let required = Set(keys.map(map))
        return rows.firstIndex { required.isSubset(of:$0.map(map)) }
    }
    private static func cols(_ header: [String], _ map: @escaping (String) -> String) -> ([String], String) -> String {
        var idx: [String:Int] = [:]
        for (i,key) in header.enumerated() { idx[map(key)] = i }
        return { row, value in
            guard let i = idx[map(value)], row.indices.contains(i) else { return "" }
            return row[i]
        }
    }
    private static func clean(_ s:String) -> String { s.trimmingCharacters(in:.whitespacesAndNewlines) }
    static func isoDate(_ token:String, date1904:Bool) -> String? {
        let s=clean(token)
        var calendar=Calendar(identifier:.gregorian)
        calendar.timeZone=TimeZone(secondsFromGMT:0)!
        let fmt=DateFormatter()
        fmt.calendar=calendar
        fmt.locale=Locale(identifier:"en_US_POSIX")
        fmt.timeZone=calendar.timeZone
        fmt.dateFormat="yyyy-MM-dd"
        if s.range(of:"^[0-9]+(?:\\.[0-9]+)?$",options:.regularExpression) != nil {
            guard let d=Double(s), d>=1, d<=100_000,
                  let base=calendar.date(from: date1904 ? DateComponents(year:1904,month:1,day:1):DateComponents(year:1899,month:12,day:30)),
                  let real=calendar.date(byAdding:.day,value:Int(d.rounded(.down)),to:base) else { return nil }
            return fmt.string(from:real)
        }
        let iso:String
        if s.range(of:"^[0-9]{1,2}[/.-][0-9]{1,2}[/.-][0-9]{4}$",options:.regularExpression) != nil {
            let k=s.split(whereSeparator:{"/.-".contains($0)})
            guard k.count==3,let m=Int(k[1]),let d=Int(k[0]) else {return nil}
            iso=String(k[2])+String(format:"-%02d-%02d",m,d)
        } else {
            iso=String(s.prefix(10))
        }
        guard iso.range(of:"^[0-9]{4}-[0-9]{2}-[0-9]{2}$",options:.regularExpression) != nil,
              let parsed=fmt.date(from:iso),fmt.string(from:parsed)==iso else{return nil}
        return iso
    }
    private static func cents(_ raw:String) -> Int? {
        var s=raw.filter { !$0.isWhitespace && $0 != "€" }
        if s.isEmpty {return 0}
        if s.contains(",") {s=s.replacingOccurrences(of:".",with:"").replacingOccurrences(of:",",with:".")}
        guard s.range(of:"^[+-]?[0-9]+(?:\\.[0-9]+)?$",options:.regularExpression) != nil,
              let n=Double(s),n.isFinite,abs(n)<=1_000_000_000 else {return nil}
        return Int(floor(n*100+0.5))
    }
    static func merge(_ old:[Row], _ incoming:[Row]) -> ([Row],Int) {
        var result=old, matched=Set<Int>(), dups=0
        for item in incoming {
            let key=item.referenceKey
            let hit=key.flatMap{k in old.indices.first{!matched.contains($0)&&old[$0].referenceKey==k}}
                ?? old.indices.first{!matched.contains($0)&&old[$0].fingerprint==item.fingerprint
                    && (item.reference.isEmpty || old[$0].reference.isEmpty)}
            if let i=hit {
                matched.insert(i);dups+=1
                if (result[i].reference.isEmpty && !item.reference.isEmpty) ||
                    (result[i].counterparty.isEmpty && !item.counterparty.isEmpty) {
                    if result[i].reference.isEmpty {result[i].reference=item.reference}
                    if result[i].counterparty.isEmpty {result[i].counterparty=item.counterparty}
                    if !item.bankSubcategory.isEmpty {result[i].bankSubcategory=item.bankSubcategory}
                    if !item.bankType.isEmpty {result[i].bankType=item.bankType}
                }
            }else{result.append(item)}
        }
        return (result,dups)
    }
    static func parse(_ sheets:[Sheet], date1904:Bool=false) throws -> Preview {
        let prioritized=sheets.filter{norm($0.name) == "OPERATIONS"} + sheets.filter{norm($0.name) != "OPERATIONS"}
        var all:[Row]=[], rules:[Rule]=[], merchants:[Merchant]=[], categories:[String]=[], warnings:[String]=[]
        var found=false, duplicates=0
        for sheet in prioritized {
            let rows=sheet.rows
            let classified=locate(rows,["Date","Commerçant","Dépense €","Entrée €"],norm)
            let raw=locate(rows,bankHeaders,bank)
            if let h=classified ?? raw {
                found=true
                let legacy=classified != nil
                let key: (String)->String = legacy ? norm : bank
                var get=cols(rows[h],key)
                var parsed:[Row]=[]
                for i in rows.indices.dropFirst(h+1) {
                    let cells=rows[i]
                    if !legacy,locate([cells],bankHeaders,bank) != nil{get=cols(cells,bank);continue}
                    let inputDate=get(cells,legacy ? "Date":"Date comptabilisation")
                    let label=clean(get(cells,legacy ? "Commerçant":"Libellé simplifié"))
                    if inputDate.isEmpty && label.isEmpty {continue}
                    if bank(inputDate)=="DATE COMPTABILISATION" || norm(inputDate)=="DATE"{continue}
                    guard let d=isoDate(inputDate,date1904:date1904),!label.isEmpty else{
                        warnings.append("\(sheet.name) · ligne \(i+1) : date ou libellé invalide.")
                        continue
                    }
                    guard let minus=cents(get(cells,legacy ? "Dépense €":"Débit")),
                          let plus=cents(get(cells,legacy ? "Entrée €":"Crédit")),
                          (minus==0) != (plus==0) else{
                        warnings.append("\(sheet.name) · ligne \(i+1) : débit/crédit ambigu ou nul.")
                        continue
                    }
                    var item=Row(date:d,merchant:label,amountCents:abs(plus)-abs(minus))
                    item.detail=clean(get(cells,legacy ? "Détail":"Libellé opération"))
                    item.reference=get(cells,"Référence")
                    item.bankCategory=get(cells,"Catégorie banque")
                    item.bankSubcategory=get(cells,"Sous-catégorie banque")
                    item.bankType=get(cells,"Type opération")
                    if legacy{
                        item.initialCategory=get(cells,"Catégorie retenue")
                        if item.initialCategory.isEmpty{item.initialCategory=get(cells,"Pré-tri initial")}
                        item.initialNature=get(cells,"Nature retenue")
                        if item.initialNature.isEmpty{item.initialNature=get(cells,"Nature initiale")}
                        item.categoryOverride=get(cells,"Catégorie ponctuelle ▼")
                        item.natureOverride=get(cells,"Nature ponctuelle ▼")
                        item.note=get(cells,"Notes personnelles")
                        item.counterparty=get(cells,"Compte contrepartie")
                    }
                    parsed.append(item)
                }
                let combined=merge(all,parsed)
                all=combined.0;duplicates+=combined.1
            }
            if let h=locate(rows,["Mot-clé","Catégorie","Nature"],norm) {
                let get=cols(rows[h],norm)
                for r in rows.dropFirst(h+1){
                    let keyword=clean(get(r,"Mot-clé")),category=clean(get(r,"Catégorie")),nature=clean(get(r,"Nature"))
                    let custom=clean(get(r,"Catégories possibles"))
                    if !keyword.isEmpty && !category.isEmpty && natures.contains(nature) {
                        rules.append(Rule(keyword:keyword,category:category,nature:nature))
                    }
                    if !custom.isEmpty{categories.append(custom)}
                }
            }
            if let h=locate(rows,["Commerçant (clé)","Catégorie commune ▼","Nature commune ▼"],norm) {
                let get=cols(rows[h],norm)
                for r in rows.dropFirst(h+1){
                    let id=clean(get(r,"Commerçant (clé)")),category=get(r,"Catégorie commune ▼"),nature=get(r,"Nature commune ▼")
                    let confidence=get(r,"Fiabilité du pré-tri")
                    if !id.isEmpty && !category.isEmpty && natures.contains(nature) {
                        merchants.append(Merchant(key:id,category:category,nature:nature,confidence:confidence))
                    }
                }
            }
        }
        guard found else { throw AtlasLocalCSVError.header }
        return Preview(rows:all,rules:rules,merchants:merchants,categories:categories,warnings:warnings,internalDuplicates:duplicates)
    }
}

