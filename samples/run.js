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
 @Test void mock(){ List<String> l=mock(); l.add("x"); verify(l).add("y"); }
 @Test void multi(){ Assertions.assertAll(()->Assertions.assertEquals(1,2),()->Assertions.assertTrue(false,"kh\u00f4ng \u0111\u00fang ti\u1ebfng Vi\u1ec7t")); }
 @Test void npe(){ String s=null; s.length(); }
 @Test void out(){ for(int i=0;i<5;i++) System.out.println("log line "+i); }
 @Disabled @Test void skip(){}
}`);
put('mvn1/src/test/java/com/acme/OkTest.java','package com.acme; class OkTest { @org.junit.jupiter.api.Test void ok(){} }');
sh('mvn-test-fail','mvn1','mvn -B test');sh('mvn-test-fail-utf8','mvn1','mvn -B -q test',{MAVEN_OPTS:'-Dstdout.encoding=UTF-8 -Dsun.stdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -Dsun.stderr.encoding=UTF-8'});
sh('mvn-one-ok','mvn1','mvn -B test -Dtest=OkTest');sh('mvn-no-test-match','mvn1','mvn -B test -Dtest=NopeTest');
sh('mvn-package-skip','mvn1','mvn -B package -DskipTests');sh('mvn-bad-goal','mvn1','mvn -B install:nope install');sh('mvn-tree','mvn1','mvn -B dependency:tree');sh('mvn-X','mvn1','mvn -B -X compile');
// 2 compile errors
put('mvn2/pom.xml',pom('mvn2'));put('mvn2/src/main/java/A.java','import java.util.List;\nclass A {\n int x = "s";\n List<String> l = List.of(1,2);\n void f(){ g(); return 1; }\n /* \u0111\u01a1n h\u00e0ng */ @Deprecated void h(){ new Date(2020,1,1); }\n}\n');put('mvn2/src/main/java/B.java','class B { void m() { int a = 1 } }\n');sh('mvn-syntax','mvn2','mvn -B compile');
put('mvn2/src/main/java/B.java','class B { }\n');sh('mvn-compile','mvn2','mvn -B compile');sh('mvn-compile-jdk8','mvn2','mvn -B compile -Dmaven.compiler.release=99');
// 3 dependency and pom errors
put('mvn3/pom.xml',pom('mvn3',`<dependencies>${dep('com.nope','nope','9','compile')}</dependencies>`));sh('mvn-dep-missing','mvn3','mvn -B compile');put('mvn4/pom.xml','<project><modelVersion>4.0.0</modelVersion><groupId>a</groupId></project>');sh('mvn-pom-bad','mvn4','mvn -B compile');
put('mvn5/pom.xml','<project>');sh('mvn-pom-xml','mvn5','mvn -B compile');fs.mkdirSync(W+'\\empty',{recursive:true});sh('mvn-no-pom','empty','mvn -B test');
// 4 spring boot context failure + web log, multi module
const par='<parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.4.1</version></parent>';
put('sb/pom.xml',pom('sb',`<dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>${dep('org.springframework.boot','spring-boot-starter-test')}</dependencies><build><plugins><plugin><groupId>org.springframework.boot</groupId><artifactId>spring-boot-maven-plugin</artifactId></plugin></plugins></build>`,par,'<java.version>17</java.version>'));
put('sb/src/main/java/com/acme/App.java','package com.acme; import org.springframework.boot.*; import org.springframework.boot.autoconfigure.*; @SpringBootApplication public class App { public static void main(String[] a){ SpringApplication.run(App.class,a);} }');
put('sb/src/main/java/com/acme/Svc.java','package com.acme; @org.springframework.stereotype.Service public class Svc { public Svc(Missing m){} } interface Missing {}');
put('sb/src/main/java/com/acme/Ctl.java','package com.acme; import org.springframework.web.bind.annotation.*; @RestController class Ctl { @GetMapping("/x") String x(){ return "a"; } }');
put('sb/src/test/java/com/acme/AppTest.java','package com.acme; @org.springframework.boot.test.context.SpringBootTest class AppTest { @org.junit.jupiter.api.Test void loads(){} }');
sh('sb-context-fail','sb','mvn -B test');
put('sb/src/main/java/com/acme/Svc.java','package com.acme; class Svc {}');
put('sb/src/test/java/com/acme/CtlTest.java','package com.acme; import org.springframework.beans.factory.annotation.*; import org.springframework.boot.test.autoconfigure.web.servlet.*; import org.springframework.test.web.servlet.*; import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*; import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*; @WebMvcTest(Ctl.class) class CtlTest { @Autowired MockMvc m; @org.junit.jupiter.api.Test void x() throws Exception { m.perform(get("/x")).andExpect(status().isOk()).andExpect(content().string("b")); m.perform(get("/y")).andExpect(status().isOk()); } }');
sh('sb-mockmvc-fail','sb','mvn -B test');sh('sb-verify-ok','sb','mvn -B verify -Dtest=AppTest');
put('mm/pom.xml',pom('mm','<packaging>pom</packaging><modules><module>a</module><module>b</module><module>c</module></modules>'));const pp='<parent><groupId>com.acme</groupId><artifactId>mm</artifactId><version>1.0</version></parent>';for(const m of ['a','b','c'])put(`mm/${m}/pom.xml`,pom(m,'',pp));put('mm/b/src/main/java/B.java','class B { Foo f; }');sh('mm-fail','mm','mvn -B install');
// checkstyle, enforcer
put('cs/pom.xml',pom('cs','<build><plugins><plugin><artifactId>maven-checkstyle-plugin</artifactId><version>3.6.0</version><executions><execution><phase>validate</phase><goals><goal>check</goal></goals></execution></executions><configuration><violationSeverity>warning</violationSeverity><failsOnError>true</failsOnError><consoleOutput>true</consoleOutput></configuration></plugin></plugins></build>'));put('cs/src/main/java/A.java','class A { int X; void f(int a){ if(a==1) return; } }');sh('mvn-checkstyle','cs','mvn -B verify');
// gradle
const g=(d,extra='')=>{put(d+'/settings.gradle',`rootProject.name='${d}'`);put(d+'/build.gradle',`plugins { id 'java' }\nrepositories { mavenCentral() }\ndependencies { testImplementation 'org.junit.jupiter:junit-jupiter:5.11.4'; testRuntimeOnly 'org.junit.platform:junit-platform-launcher' }\ntest { useJUnitPlatform() }\n${extra}`);};
g('g1');put('g1/src/main/java/A.java','class A { int f(){ return 1; } }');put('g1/src/test/java/BadTest.java','import org.junit.jupiter.api.*; class BadTest { @Test void a(){ Assertions.assertEquals(1,2,"sai gi\u00e1 tr\u1ecb"); } @Test void b(){ new A().f(); String s=null; s.length(); } @Test void c(){} }');
sh('gradle-test-fail','g1','gradle --console=plain test');sh('gradle-test-full','g1','gradle --console=plain test -i');sh('gradle-one','g1','gradle --console=plain test --tests "BadTest.c"');sh('gradle-nomatch','g1','gradle --console=plain test --tests "Nope"');sh('gradle-deps','g1','gradle --console=plain dependencies --configuration testRuntimeClasspath');sh('gradle-build-ok','g1','gradle --console=plain build -x test');
put('g1/src/main/java/A.java','class A { int f(){ return "x"; } Foo y; }');sh('gradle-compile','g1','gradle --console=plain build');
g('g2',"apply plugin: 'checkstyle'\ncheckstyle { maxWarnings = 0 }\ntask hello { doLast { println 'hello out' } }\nbuild.dependsOn hello");put('g2/src/main/java/A.java','class A { }');put('g2/config/checkstyle/checkstyle.xml','<?xml version="1.0"?><!DOCTYPE module PUBLIC "-//Checkstyle//DTD Checkstyle Configuration 1.3//EN" "https://checkstyle.org/dtds/configuration_1_3.dtd"><module name="Checker"><module name="TreeWalker"><module name="MissingJavadocType"><property name="scope" value="private"/></module></module></module>');sh('gradle-checkstyle','g2','gradle --console=plain check');sh('gradle-println','g2','gradle --console=plain hello classes');
put('g3/build.gradle','plugins { id "java" \n foo {');sh('gradle-script-error','g3','gradle --console=plain build');sh('gradle-bad-task','g2','gradle --console=plain compilex');
// git for windows
const gi=c=>spawnSync('git',c,{cwd:W+'\\r',env:{...process.env,GIT_AUTHOR_NAME:'t',GIT_AUTHOR_EMAIL:'t@e',GIT_COMMITTER_NAME:'t',GIT_COMMITTER_EMAIL:'t@e'}});put('r/ti\u1ebfng Vi\u1ec7t.txt','a\r\nb\r\n');put('r/a b.txt','1\n');gi(['init','-b','main']);gi(['add','-A']);gi(['commit','-m','th\u00eam \u0111\u01a1n h\u00e0ng']);put('r/ti\u1ebfng Vi\u1ec7t.txt','a\r\nc\r\n');sh('git-vn-status','r','git status --porcelain=v1 --branch');sh('git-vn-diff','r','git diff');sh('git-vn-log','r','git log --stat');
sh('py-vn','r','python -c "print(\'ti\\u1ebfng\')"');sh('findstr','r','findstr /s /n a *.txt');
