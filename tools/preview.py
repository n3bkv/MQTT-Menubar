from pathlib import Path
base=Path(__file__).resolve().parents[1]
s=(base/'source/dashboard.html').read_text()
for key,path in [('CORE','source/model.js'),('UI','source/ui.js'),('PREVIEW','tools/demo.js')]:
    s=s.replace('/*'+key+'*/',(base/path).read_text())
(base/'MQTT-Menubar-Preview.html').write_text(s)
