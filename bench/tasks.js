'use strict';
// Repair tasks for the A/B measurement in Kiro. Each fault makes the check fail; "node bench/ab.js verify" proves it.
const OWNER = 'src/main/java/org/springframework/samples/petclinic/owner';
const RULE = 'Find the cause, fix the main code and prove it with that command. Do not change tests, and do not change anything unrelated.';
const CLINIC = 'spring-petclinic';
const ANGULAR = 'spring-petclinic-angular';

module.exports = [
  { id: 'java-1', repo: CLINIC, check: 'mvn test -Dtest=PetValidatorTests', prompt: `"mvn test -Dtest=PetValidatorTests" fails. ${RULE}`,
    edits: [[`${OWNER}/PetValidator.java`, 'MAX_NAME_LENGTH = 30', 'MAX_NAME_LENGTH = 300']] },
  { id: 'java-2', repo: CLINIC, check: 'mvn test-compile', prompt: `"mvn test-compile" fails. ${RULE}`,
    edits: [[`${OWNER}/Owner.java`, 'return this.city;', 'return this.town;'], [`${OWNER}/PetValidator.java`, 'String name = pet.getName();', 'int name = pet.getName();'], [`${OWNER}/OwnerRepository.java`, 'Page<Owner> findBy', 'Pag<Owner> findBy']] },
  { id: 'java-3', repo: CLINIC, check: 'mvn test -Dtest=ClinicServiceTests', prompt: `"mvn test -Dtest=ClinicServiceTests" fails. ${RULE}`,
    edits: [[`${OWNER}/OwnerRepository.java`, 'Optional<Owner> findById(Integer id);', 'Optional<Owner> findById(Integer id);\n\n\tOptional<Owner> findByNickname(String nickname);']] },
  { id: 'java-4', repo: CLINIC, check: 'mvn test -Dtest=ClinicServiceTests', prompt: `"mvn test -Dtest=ClinicServiceTests" fails. ${RULE}`,
    edits: [['src/main/resources/application.properties', '/schema.sql', '/schemas.sql']] },
  { id: 'java-5', repo: CLINIC, check: 'mvn test', prompt: `"mvn test" fails. ${RULE}`,
    edits: [[`${OWNER}/PetValidator.java`, 'if (pet.getBirthDate() == null) {', 'if (pet.getBirthDate() != null) {']] },
  { id: 'java-6', repo: 'jsoup', check: 'mvn test -Dtest=org.jsoup.internal.*Test', prompt: `"mvn test -Dtest=org.jsoup.internal.*Test" fails. ${RULE}`,
    edits: [['src/main/java/org/jsoup/internal/StringUtil.java', 'if (string == null || string.isEmpty())\n            return true;', 'if (string == null || string.isEmpty())\n            return false;']] },
  { id: 'java-7', repo: 'jsoup', check: 'mvn test -Dtest=org.jsoup.select.*Test', prompt: `"mvn test -Dtest=org.jsoup.select.*Test" fails. ${RULE}`,
    edits: [['src/main/java/org/jsoup/select/Elements.java', 'if (element.hasClass(className))\n                return true;', 'if (element.hasClass(className))\n                return false;']] },
  { id: 'angular-1', repo: ANGULAR, check: 'npx ng test --watch=false', prompt: `"npx ng test --watch=false" fails. ${RULE}`,
    edits: [['src/app/owners/owner.service.ts', ".get<Owner>(this.entityUrl + '/' + ownerId)", ".get<Owner>(this.entityUrl + '/id/' + ownerId)"]] },
  { id: 'angular-2', repo: ANGULAR, check: 'npm run build', prompt: `"npm run build" fails. ${RULE}`,
    edits: [['src/app/owners/owner.service.ts', "entityUrl = environment.REST_API_URL + 'owners';", "entityUrl: number = environment.REST_API_URL + 'owners';"]] },
  { id: 'angular-3', repo: ANGULAR, check: 'npm run build', prompt: `"npm run build" fails. ${RULE}`,
    edits: [['src/app/owners/owner-list/owner-list.component.html', '{{ owner.city }}', '{{ owner.town }}']] },
];
