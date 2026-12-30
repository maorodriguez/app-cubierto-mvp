// Spanish and English words that say nothing on their own, left out of the surveys' word cloud: articles, prepositions, pronouns,
// conjunctions and auxiliary verbs. Written without accents, as the words are compared; shorter than 3 letters are left out anyway.
const es = `
  las los una unas unos del ante bajo cabe con contra desde durante entre hacia hasta mediante para por segun sin sobre tras via
  ella ellas ello ellos nos nosotras nosotros usted ustedes vosotras vosotros mio mia mios mias tuyo tuya tuyos tuyas suyo suya suyos suyas
  mis tus sus nuestro nuestra nuestros nuestras vuestro vuestra vuestros vuestras les que quien quienes cual cuales cuyo cuya cuyos cuyas
  este esta esto estos estas ese esa eso esos esas aquel aquella aquello aquellos aquellas algo alguien algun alguna alguno algunas algunos
  nada nadie ningun ninguna ninguno cada otro otra otros otras mismo misma mismos mismas todo toda todos todas cuanto cuanta cuantos cuantas
  donde cuando como aunque porque pero sino pues mientras
  soy eres somos sois son era eras eramos eran fui fuiste fue fuimos fueron sea seas seamos sean sido siendo ser sera seran seria serian
  estoy estas esta estamos estan estaba estabas estabamos estaban estuve estuvo estuvimos estuvieron este estes estemos esten estado estando estar estara estaria
  muy mas menos tan tanto tanta tantos tantas mucho mucha muchos muchas poco poca pocos pocas demasiado demasiada demasiados demasiadas
  siempre nunca antes despues
  tambien tampoco ademas solo solamente apenas casi quizas entonces asi aun todavia aqui ahi alli alla aca
  conmigo contigo consigo cualquier cualquiera cualesquiera quienquiera ambos ambas varios varias demas
  fuera fueras fueramos fueran fuese fueses fuesemos fuesen seais seriamos serias sere seras seremos
  estare estaras estaremos estaran estarias estariamos estarian estuviste estuvimos estuviera estuvieras estuvieramos estuvieran
  estuviese estuviesen estabais esteis
  hube hubiste hubimos hubiera hubieras hubieramos hubieran hubiese hubiesen hayas hayamos hayais habre habras habremos habran
  habria habrias habriamos habrian
  tener tengo tienes tiene tenemos teneis tienen tenga tengas tengamos tengais tengan tendre tendras tendra tendremos tendreis tendran
  tendria tendrias tendriamos tendriais tendrian tenia tenias teniamos teniais tenian tuve tuviste tuvo tuvimos tuvisteis tuvieron
  tuviera tuvieras tuvieramos tuvierais tuvieran tuviese tuvieses tuviesemos tuvieseis tuviesen teniendo tenido tenida tenidos tenidas tened
  has hemos han habia habias habiamos habian hubo hubieron haya hayan habido habiendo haber habra habria hay
  poder puedo puedes puede podemos podeis pueden pueda puedas podamos podais puedan podia podias podiamos podiais podian
  pude pudiste pudo pudimos pudisteis pudieron podre podras podra podremos podreis podran podria podrias podriamos podriais podrian
  pudiera pudieras pudieramos pudierais pudieran pudiese pudieses pudiesemos pudieseis pudiesen pudiendo podido
  deber debo debes debe debemos debeis deben deba debas debamos debais deban debia debias debiamos debiais debian
  debi debiste debio debimos debisteis debieron debere deberas debera deberemos debereis deberan deberia deberias deberiamos deberiais deberian
  debiera debieras debieramos debierais debieran debiese debieses debiesemos debieseis debiesen debiendo debido
`
const en = `
  the and but nor for yet either neither both whether because although though while unless since than then
  about above across after against along among around before behind below beneath beside between beyond down during except from inside
  into like near off onto out outside over past through throughout till toward towards under underneath until unto upon with within without
  your his more most much many few only now
  you she him her its our their them they mine yours hers ours theirs myself yourself himself herself itself ourselves yourselves themselves
  this that these those who whom whose which what some any each every all none one another other such same
  are was were been being have has had having does did doing done will would shall should can cannot could may might must
  someone somebody anyone anybody everyone everybody nobody something anything everything nothing
  not too very here there when where why how just also
`
export const STOP_WORDS: ReadonlySet<string> = new Set(`${es} ${en}`.split(/\s+/).filter(Boolean))
