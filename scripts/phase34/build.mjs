import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import pkg from "../../package.json" with {type:"json"};

const root=path.resolve(import.meta.dirname,"../..");
const tools=process.env.WIX_TOOLS || path.join(root,".tools/wix/tools");
const output=path.join(root,"output/phase34");
fs.mkdirSync(output,{recursive:true});
const work=fs.mkdtempSync(path.join(output,"candidate-"));
console.log(work);
const payload=path.join(work,"payload");
const run=(exe,args,cwd=work)=>execFileSync(exe,args,{cwd,windowsHide:true,stdio:"inherit"});
const ps=path.join(process.env.SystemRoot,"System32/WindowsPowerShell/v1.0/powershell.exe");
run(process.execPath,["scripts/build.js"],root);
fs.cpSync(path.join(root,"dist"),payload,{recursive:true});
run(process.execPath,[process.env.npm_execpath,"ci","--omit=dev","--no-audit","--no-fund"],payload);
run(process.execPath,["--input-type=module","-e","import Database from 'better-sqlite3';import {Dpapi} from '@primno/dpapi';import koffi from 'koffi';new Database(':memory:').close();if(!Dpapi || !koffi)process.exit(1)"],payload);
fs.copyFileSync(process.execPath,path.join(payload,"node.exe"));
const cert=process.env.EMS_SIGN_THUMBPRINT;
function sign(file) {
    if(!cert) return;
    if(!/^[a-f0-9]{40}$/i.test(cert) || !process.env.EMS_TIMESTAMP_URL?.startsWith("https://")) throw Error("Set signing certificate and HTTPS timestamp service");
    run(process.env.EMS_SIGNTOOL||"signtool.exe",["sign","/sha1",cert,"/fd","SHA256","/tr",process.env.EMS_TIMESTAMP_URL,"/td","SHA256",file]);
}
for(const name of ["Launch.ps1","Verify.ps1"]) {
    const dest=path.join(payload,name);
    fs.copyFileSync(path.join(import.meta.dirname,name),dest);
    if(cert) run(ps,["-NoProfile","-File",path.join(import.meta.dirname,"Sign.ps1"),dest]);
}
const xml=s=>s.replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;");
const id=s=>"F"+createHash("sha256").update(s).digest("hex").slice(0,30);
function directory(dir) {
    const entries=fs.readdirSync(dir,{withFileTypes:true});
    const rel=path.relative(payload,dir);
    const files=[],children=[];
    for(const entry of entries) {
        const src=path.join(dir,entry.name);
        const key=id(path.relative(payload,src));
        if (entry.name===".bin") continue;
        if(entry.isDirectory()) children.push('<Directory Id="'+key+'" Name="'+xml(entry.name)+'">'+directory(src)+'</Directory>');
        else if(entry.isFile()) files.push('<File Id="'+(entry.name==="Launch.ps1"&&!rel?"Launch":key)+'" Source="'+xml(src)+'" KeyPath="no"/>');
        else throw Error("Unexpected link: "+src);
    }
    const name=id("component:"+rel);
    const guid=createHash("sha256").update("EMS-Agent-x64:"+rel).digest("hex").slice(0,32)
        .replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,"$1-$2-$3-$4-$5");
    const shortcut=folder=>'<Shortcut Id="Link'+folder+'" Directory="'+folder+'" Name="EMS Agent" WorkingDirectory="INSTALL" Target="[System64Folder]WindowsPowerShell\\v1.0\\powershell.exe" Arguments="-NoProfile -File &quot;[#Launch]&quot;"/>';
    return (files.length?'<Component Id="'+name+'" Guid="'+guid+'" Win64="yes"><RegistryValue Root="HKCU" Key="Software\\EMS\\Agent" Name="'+name+'" Type="string" Value="'+pkg.version+'" KeyPath="yes"/>'+files.join("")+
        (rel?"":shortcut("ProgramMenuFolder")+shortcut("StartupFolder"))+'<RemoveFolder Id="R'+name+'" On="uninstall"/></Component>':"")+children.join("");
}
const msi="EMS-Agent-"+pkg.version+"-x64"+(cert?"":"-UNSIGNED")+".msi";
fs.writeFileSync(path.join(work,"agent.wxs"),`<Wix xmlns="http://schemas.microsoft.com/wix/2006/wi">
<Product Id="*" Name="EMS Agent" Language="1033" Version="${pkg.version}" Manufacturer="EMS" UpgradeCode="2F0ABDFD-C4DF-4D9C-8A01-48E45E74A3D7">
<Package InstallerVersion="500" Compressed="yes" InstallScope="perUser" InstallPrivileges="limited" Platform="x64"/>
<MajorUpgrade AllowDowngrades="yes" Schedule="afterInstallInitialize"/>
<MediaTemplate EmbedCab="yes" CompressionLevel="mszip"/>
<Directory Id="TARGETDIR" Name="SourceDir">
<Directory Id="ProgramMenuFolder"/><Directory Id="StartupFolder"/>
<Directory Id="LocalAppDataFolder"><Directory Id="INSTALL" Name="EMS Agent App">${directory(payload)}</Directory></Directory>
</Directory>
<Feature Id="Agent" Level="1"><ComponentGroupRef Id="Payload"/></Feature>
</Product></Wix>`);
const source=path.join(work,"agent.wxs");
const content=fs.readFileSync(source,"utf8");
const refs=[...content.matchAll(/<Component Id="(\w+)"/g)].map(m=>'<ComponentRef Id="'+m[1]+'"/>').join("");
fs.writeFileSync(source,content.replace('<ComponentGroupRef Id="Payload"/>',refs));
run(path.join(tools,"candle.exe"),["-nologo","agent.wxs"]);
run(path.join(tools,"light.exe"),["-nologo","-sval","-out",msi,"agent.wixobj"]);
sign(msi);
const sha=createHash("sha256").update(fs.readFileSync(path.join(work,msi))).digest("hex");
if(cert) run(ps,["-NoProfile","-File","payload/Verify.ps1","-Package",msi,"-Digest",sha,"-Publisher",cert,"-Version",pkg.version]);
console.log(msi,sha);
