// Modulo di delega per il voto in assemblea (art. 7.3 dello statuto), A4, dal modello della Pro Loco.
// I campi noti arrivano già compilati; quelli vuoti restano con la riga da scrivere a mano.
import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer';

export type DelegaView = {
  logo?: string;
  delegante: { name: string; birthPlace: string; birthDate: string; city: string; province: string; postalCode: string; address: string; streetNumber: string };
  delegato: string;
  meetingDate: string;
  meetingTime: string;
  location: string;
  title: string;
};

const s = StyleSheet.create({
  page: { padding: '40 48', fontFamily: 'Helvetica', fontSize: 10.5, lineHeight: 1.7, color: '#1a1a1a' },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  logo: { width: 60, height: 60, objectFit: 'contain' },
  to: { textAlign: 'right', fontSize: 10, lineHeight: 1.4 },
  title: { marginTop: 26, marginBottom: 18, fontFamily: 'Helvetica-Bold', fontSize: 12, textAlign: 'center' },
  center: { marginVertical: 14, fontFamily: 'Helvetica-Bold', fontSize: 12, textAlign: 'center', letterSpacing: 2 },
  f: { fontFamily: 'Helvetica-Bold' },
  sign: { marginTop: 40, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  foot: { position: 'absolute', bottom: 36, left: 48, right: 48, paddingTop: 6, borderTop: '0.5 solid #999', fontSize: 8.5, color: '#555', lineHeight: 1.35 },
});

const v = (x: string, blank: string) => (x ? x : blank);

export function DelegaPdf({ d }: { d: DelegaView }) {
  const p = d.delegante;
  return (
    <Document title="Delega per il voto in assemblea" author="Pro Loco Gasperina APS" language="it">
      <Page size="A4" style={s.page}>
        <View style={s.top}>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- Image di react-pdf, non un <img> */}
          {d.logo ? <Image src={d.logo} style={s.logo} /> : <View />}
          <Text style={s.to}>All’attenzione del Consiglio Direttivo{'\n'}dell’Associazione{'\n'}Pro Loco Gasperina APS</Text>
        </View>
        <Text style={s.title}>Modello di conferimento della delega per l’esercizio del diritto di voto per conto di terzi</Text>
        <Text>
          Il/la sottoscritto/a <Text style={s.f}>{p.name}</Text>, nato/a a <Text style={s.f}>{v(p.birthPlace, '____________________')}</Text> il{' '}
          <Text style={s.f}>{v(p.birthDate, '____/____/________')}</Text>, residente a <Text style={s.f}>{p.city}</Text> ({v(p.province, '____')}), CAP{' '}
          {v(p.postalCode, '__________')} in {/^(via|viale|v\.le|piazza|p\.za|corso|c\.so|largo|vico|vicolo|contrada|c\.da|località|loc\.)\b/i.test(p.address) ? '' : 'Via '}<Text style={s.f}>{p.address}</Text> n° {v(p.streetNumber, '_____')}; documento ___________________________,
          n° ________________________ in qualità di socio della Pro Loco di Gasperina APS
        </Text>
        <Text style={s.center}>DELEGA</Text>
        <Text>
          Il/la Sig./Sig.ra <Text style={s.f}>{v(d.delegato, '_______________________________________________')}</Text>, nato/a a _____________________ il
          ____/____/________, residente a _______________________ (____), CAP __________ in Via __________________________________________ n° _____;
          documento ___________________________, n° ________________________ anch’egli socio della Pro Loco di Gasperina APS
        </Text>
        <Text style={{ marginTop: 14 }}>
          ad esercitare il diritto di voto per mio conto (secondo l’art. 7 comma 7.3 dello Statuto della Pro Loco Gasperina APS e si applica in quanto
          compatibile l’art. 2372, commi 4 e 5, del Codice Civile), durante l’assemblea dei soci della Pro Loco di Gasperina APS
          {d.title ? ` («${d.title}»)` : ''} che si terrà in data <Text style={s.f}>{v(d.meetingDate, '____/____/________')}</Text>
          {d.meetingTime ? ` alle ore ${d.meetingTime}` : ''} presso <Text style={s.f}>{v(d.location, '________________________________________')}</Text>.
        </Text>
        <View style={s.sign}>
          <Text>Lì, ______________________{'\n'}Il ____/____/________</Text>
          <Text style={{ textAlign: 'center' }}>Firma del delegante{'\n\n'}_________________________</Text>
        </View>
        <Text style={s.foot}>
          Si allega copia del documento di identità del delegante e può essere richiesta, qualora ritenuto necessario, che il delegato mostri il proprio
          documento per confermarne l’identità. Ogni socio può ricevere una sola delega (art. 7.3).
        </Text>
      </Page>
    </Document>
  );
}
