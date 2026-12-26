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
import static org.assertj.core.api.Assertions.*; import static org.mockito.Mockito.*;
import org.junit.jupiter.api.*; import java.util.*;
class BadTest {
 @Test void assertj(){ assertThat(List.of("a","b","c")).as("danh s\u00e1ch \u0111\u01a1n h\u00e0ng").containsExactly("a","c"); }
 @Test void mock(){ @SuppressWarnings("unchecked") List<String> l=mock(List.class); l.add("x"); verify(l).add("y"); }
 @Test void multi(){ Assertions.assertAll(()->Assertions.assertEquals(1,2),()->Assertions.assertTrue(false,"kh\u00f4ng \u0111\u00fang ti\u1ebfng Vi\u1ec7t")); }
 @Test void npe(){ String s=null; s.length(); }
 @Test void out(){ for(int i=0;i<5;i++) System.out.println("log line "+i); }
 @Disabled @Test void skip(){}
}`);
put('mvn1/src/test/java/com/acme/OkTest.java','package com.acme; class OkTest { @org.junit.jupiter.api.Test void ok(){} }');

const K='node '+path.join(__dirname,'..','bin','ktk.js')+' ';
sh('mvn-test-fail','mvn1','mvn -B test');sh('K-mvn-test-fail','mvn1',K+'mvn test');sh('K-mvn-one-ok','mvn1',K+'mvn test -Dtest=OkTest');sh('K-mvn-nomatch','mvn1',K+'mvn test -Dtest=NopeTest');sh('K-mvn-package-skip','mvn1',K+'mvn package -DskipTests');
const J8=process.env.JAVA_HOME_8_X64,J21=process.env.JAVA_HOME_21_X64;console.log('jdks',J8,J21);
put('vn/pom.xml',pom('vn','','','<maven.compiler.source>8</maven.compiler.source><maven.compiler.target>8</maven.compiler.target><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>'));put('vn/src/main/java/A.java','class A { \u0110\u01a1nH\u00e0ng x; }');
sh('K-vn-17','vn',K+'mvn compile');fs.writeFileSync(W+'\\vn\\.ktk.json','{"java":8}');sh('raw-vn-8','vn','mvn -B compile',{JAVA_HOME:J8});sh('K-vn-8','vn',K+'mvn compile',{JAVA_HOME:J8});
const g=(d,extra='')=>{put(d+'/settings.gradle',`rootProject.name='${d}'`);put(d+'/build.gradle',`plugins { id 'java' }\nrepositories { mavenCentral() }\ndependencies { testImplementation 'org.junit.jupiter:junit-jupiter:5.11.4'; testRuntimeOnly 'org.junit.platform:junit-platform-launcher' }\ntest { useJUnitPlatform() }\n${extra}`);};
g('g1');put('g1/src/main/java/A.java','class A { \u0110\u01a1nH\u00e0ng x; }');sh('raw-gradle-vn','g1','gradle --console=plain build');sh('K-gradle-vn','g1',K+'gradle build');
put('g1/src/main/java/A.java','class A { }');put('g1/src/test/java/BadTest.java','import org.junit.jupiter.api.*; class BadTest { @Test void a(){ Assertions.assertEquals(1,2,"sai gi\u00e1 tr\u1ecb"); } }');sh('K-gradle-test','g1',K+'gradle test');sh('K-gradle-test-i','g1',K+'gradle test -i');
const gi=c=>spawnSync('git',c,{cwd:W+'\\r',env:{...process.env,GIT_AUTHOR_NAME:'t',GIT_AUTHOR_EMAIL:'t@e',GIT_COMMITTER_NAME:'t',GIT_COMMITTER_EMAIL:'t@e'}});put('r/ti\u1ebfng Vi\u1ec7t.txt','a\r\nb\r\n');gi(['init','-b','main']);gi(['add','-A']);gi(['commit','-m','th\u00eam']);
gi(['checkout','-qb','x']);put('r/ti\u1ebfng Vi\u1ec7t.txt','a\r\nX\r\n');gi(['commit','-qam','x']);gi(['checkout','-q','main']);put('r/ti\u1ebfng Vi\u1ec7t.txt','a\r\nY\r\n');sh('K-git-status','r',K+'git status');sh('K-git-diff','r',K+'git diff');gi(['commit','-qam','y']);gi(['merge','x']);sh('K-git-conflict','r',K+'git status');sh('K-git-conflict-diff','r',K+'git diff');sh('K-git-show','r',K+'git show "HEAD:ti\u1ebfng Vi\u1ec7t.txt"');sh('K-cat','r',K+'cat "ti\u1ebfng Vi\u1ec7t.txt"');sh('K-grep','r',K+'grep -rn a .');
sh('ng-new','.','npx -y @angular/cli@latest new app --defaults --skip-git --ssr=false');
sh('K-ng-build','app',K+'ng build');sh('K-ng-test','app',K+'ng test --watch=false');put('app/src/app/app.ts',"import { Component } from '@angular/core';\n@Component({ selector: 'app-root', template: '{{ nope }}' })\nexport class App { x: number = 'a'; }\n");sh('K-ng-build-err','app',K+'ng build');sh('K-ng-test-err','app',K+'ng test --watch=false');
put('py/test_a.py','def test_a():\n    print("ti\u1ebfng Vi\u1ec7t")\n    assert "\u0111\u01a1n" == "h\u00e0ng"\n');sh('pyi','py','python -m pip install -q pytest');sh('K-pytest','py',K+'pytest');
