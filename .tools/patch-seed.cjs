const fs = require('fs')
const p = 'internal/testengine/testengine.go'
let s = fs.readFileSync(p, 'utf8')
const old = 's.networks["net001"] = &network{Name: "bridge", ID: "net001", Driver: "bridge", Scope: "local"}'
const neu = 's.networks["net001"] = &network{Name: "bridge", ID: "net001", Driver: "bridge", Scope: "local",' +
  ' Containers: map[string]json.RawMessage{"c001": json.RawMessage("{}")},' +
  ' IPAM: map[string][]map[string]string{"Config": {{"Subnet": "172.17.0.0/16", "Gateway": "172.17.0.1"}}}}'
if (!s.includes(old)) { console.log('MISS'); process.exit(1) }
s = s.replace(old, neu)
fs.writeFileSync(p, s)
console.log('seeded')