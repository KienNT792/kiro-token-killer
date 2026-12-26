const fs=require('fs'),path=require('path'),{spawnSync}=require('child_process');
const O=path.join(__dirname,'out');fs.mkdirSync(O,{recursive:true});const W='C:\\w';
const put=(f,t)=>{fs.mkdirSync(path.dirname(path.join(W,f)),{recursive:true});fs.writeFileSync(path.join(W,f),t);};
let n=0;const sh=(name,cwd,cmd,env={})=>{const r=spawnSync(cmd,{shell:true,cwd:path.join(W,cwd),env:{...process.env,...env},maxBuffer:1e9,timeout:400000,stdio:['ignore','pipe','pipe']});
 const b=Buffer.concat([r.stdout||Buffer.alloc(0),r.stderr||Buffer.alloc(0)]);const id=name;fs.writeFileSync(path.join(O,id+'.txt'),b);
 console.log(`@@@ ${id} | ${cmd} | exit ${r.status} | ${b.length}`);const t=b.toString('base64');console.log('B64:'+require('zlib').gzipSync(b).toString('base64'));};
const dep=(g,a,v,s='test')=>`<dependency><groupId>${g}</groupId><artifactId>${a}</artifactId>${v?`<version>${v}</version>`:''}<scope>${s}</scope></dependency>`;
const pom=(art,extra='',parent='',props='<maven.compiler.release>17</maven.compiler.release><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>')=>`<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion>${parent}<groupId>com.acme</groupId><artifactId>${art}</artifactId><version>1.0</version><properties>${props}</properties>${extra}</project>`;
// 1 junit + assertj + mockito failures, Vietnamese text
put('mvn1/pom.xml',pom('mvn1',`<dependencies>${dep('org.junit.jupiter','junit-jupiter','5.11.4')}${dep('org.assertj','assertj-core','3.26.3')}${dep('org.mockito','mockito-core','5.14.2')}</dependencies><build><plugins><plugin><artifactId>maven-surefire-plugin</artifactId><version>3.5.2</version></plugin></plugins></build>`));
put('mvn1/src/main/java/com/acme/A.java','package com.acme; public class A { public String hi(){ return "xin chao"; } }');
put('mvn1/src/test/java/com/acme/BadTest.java',`package com.acme;
import static org.assertj.core.api.Assertions.*; import org.mockito.Mockito;
import org.junit.jupiter.api.*; import java.util.*;
class BadTest {
 @Test void assertj(){ assertThat(List.of("a","b","c")).as("danh s\u00e1ch \u0111\u01a1n h\u00e0ng").containsExactly("a","c"); }
 @Test void mock(){ @SuppressWarnings("unchecked") List<String> l=Mockito.mock(List.class); l.add("x"); Mockito.verify(l).add("y"); }
 @Test void multi(){ Assertions.assertAll(()->Assertions.assertEquals(1,2),()->Assertions.assertTrue(false,"kh\u00f4ng \u0111\u00fang ti\u1ebfng Vi\u1ec7t")); }
 @Test void npe(){ String s=null; s.length(); }
 @Test void out(){ for(int i=0;i<5;i++) System.out.println("log line "+i); }
 @Disabled @Test void skip(){}
}`);
put('mvn1/src/test/java/com/acme/OkTest.java','package com.acme; class OkTest { @org.junit.jupiter.api.Test void ok(){} }');

const K='node '+path.join(__dirname,'..','bin','ktk.js')+' ';
sh('mvn-test-fail','mvn1','mvn -B test');sh('K-mvn-test-fail','mvn1',K+'mvn test');sh('K-mvn-one-ok','mvn1',K+'mvn test -Dtest=OkTest');sh('K-mvn-nomatch','mvn1',K+'mvn test -Dtest=NopeTest');sh('K-mvn-package-skip','mvn1',K+'mvn package -DskipTests');
sh('K-mvn-q','mvn1',K+'mvn -q test');sh('K-grep','mvn1',K+'grep -rn assertj src');