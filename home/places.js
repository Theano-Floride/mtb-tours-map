/* Places on the world map of the home page. `at` is [longitude, latitude]; `figure` + `unit` is the note on the map.
   Figures read in December 2026 from the place's own site, or from Trailforks where `from` says so (its totals count
   every mapped trail, rounded from miles). `top` places get their label first when there is no room for all;
   `phone` ones keep it even with the whole world on a phone, being far enough from its edges.
   The ones that are also in "Your next destination" (index.html) must keep the same figure there. */
'use strict';
const TF = 'Trailforks';
const WORLD_PLACES = [
  { region: 'North America', places: [
    { name: 'Whistler', where: 'Canada', at: [-122.95, 50.12], figure: '1,490 m', unit: 'vertical', about: 'The lift-served bike park, from first-timer green to double black.', link: 'https://www.whistler.com/activities/biking/bike-park/', top: true },
    { name: 'Squamish', where: 'Canada', at: [-123.16, 49.7], figure: '300+ km', unit: 'of trails', about: 'Forest and granite singletrack between Vancouver and Whistler.', link: 'https://www.exploresquamish.com/explore/mountain-biking' },
    { name: 'Mont-Sainte-Anne', where: 'Quebec, Canada', at: [-70.93, 47.09], figure: '100+ km', unit: 'of trails', about: 'World Cup mountain near Quebec City, open May to October.', link: 'https://www.sepaq.com/en/destinations/parc-mont-sainte-anne/activities/mountain-biking', top: true },
    { name: 'Kingdom Trails', where: 'Vermont, USA', at: [-71.94, 44.59], figure: '160+ km', unit: 'of trails', about: 'A non-profit trail network around the village of East Burke.', link: 'https://kingdomtrails.org/' },
    { name: 'Pisgah and Brevard', where: 'North Carolina, USA', at: [-82.73, 35.23], figure: '680 km', unit: 'of trails', about: 'Rooty, rocky mountain trails in the southern Appalachians.', link: 'https://trailforks.com/region/brevard', from: TF },
    { name: 'Bentonville', where: 'Arkansas, USA', at: [-94.21, 36.37], figure: '800 km', unit: 'of trails', about: 'Purpose-built trails that start in town and run across Northwest Arkansas.', link: 'https://www.visitbentonville.com/bike/', top: true },
    { name: 'Crested Butte', where: 'Colorado, USA', at: [-106.98, 38.87], figure: '1,200 km', unit: 'of trails', about: 'High alpine singletrack across the Gunnison Valley, May to October.', link: 'https://www.skicb.com/travel-guide/crested-butte-mountain-biking.aspx', top: true },
    { name: 'Park City', where: 'Utah, USA', at: [-111.5, 40.65], figure: '640+ km', unit: 'of trails', about: 'One connected network around a ski town.', link: 'https://www.visitparkcity.com/outdoors/biking/mountain-biking/' },
    { name: 'Moab', where: 'Utah, USA', at: [-109.55, 38.57], figure: '43 km', unit: 'in one descent', about: 'The Whole Enchilada drops over 2,100 m from Burro Pass to the Colorado River.', link: 'https://www.blm.gov/visit/search-details/14501/2' },
    { name: 'Sedona', where: 'Arizona, USA', at: [-111.76, 34.87], figure: '580 km', unit: 'of trails', about: 'Technical singletrack among red rock towers.', link: 'https://www.trailforks.com/region/sedona/', from: TF },
  ] },
  { region: 'South America', places: [
    { name: 'Medellín and Antioquia', where: 'Colombia', at: [-75.6, 6.27], figure: '270 km', unit: 'of trails', about: 'Steep green mountains around the city.', link: 'https://trailforks.com/region/antioquia', from: TF, top: true },
    { name: 'Cusco and the Sacred Valley', where: 'Peru', at: [-71.98, -13.52], figure: '335 km', unit: 'of trails', about: 'Long Andean descents on old paths, from very high starts.', link: 'https://trailforks.com/region/cuzco-region', from: TF, top: true, phone: true },
    { name: 'Nevados de Chillán', where: 'Chile', at: [-71.41, -36.9], figure: '47 km', unit: 'of trails', about: 'Volcano bike park, open January to April.', link: 'https://www.trailforks.com/region/chillan/', from: TF },
    { name: 'Cerro Catedral, Bariloche', where: 'Argentina', at: [-71.46, -41.17], figure: '63 km', unit: 'of trails', about: 'Patagonian trails above the lakes.', link: 'https://trailforks.com/region/cerro-catedral', from: TF, top: true },
  ] },
  { region: 'Europe', places: [
    { name: 'Portes du Soleil', where: 'France and Switzerland', at: [6.71, 46.18], figure: '600 km', unit: 'of trails', about: 'Five bike parks in one lift network, including Morzine, Les Gets and Châtel.', link: 'https://en.portesdusoleil.com/activities/summer/bikeparks.html', top: true },
    { name: 'Davos Klosters', where: 'Switzerland', at: [9.82, 46.8], figure: '700 km', unit: 'of trails', about: 'High mountain singletrack straight above the town.', link: 'https://www.davos.ch/en/activities/on-the-bike/mountain-bike' },
    { name: 'Livigno', where: 'Italy', at: [10.14, 46.54], figure: '50+ km', unit: 'at Carosello 3000', about: 'Fourteen trails in the Carosello 3000 bike area, open from June.', link: 'https://www.livigno.eu/en/flow-trails' },
    { name: 'Paganella', where: 'Dolomites, Italy', at: [11.01, 46.16], figure: '25', unit: 'bike trails', about: 'Lift-served bike park above Andalo, nine of its trails flow lines.', link: 'https://www.paganellabikepark.com/en' },
    { name: 'Finale Ligure', where: 'Italy', at: [8.34, 44.17], figure: '200+', unit: 'trails', about: 'Fast, rocky limestone trails above the sea.', link: 'https://www.finaleoutdoor.com/en', top: true },
    { name: 'Leogang', where: 'Austria', at: [12.76, 47.44], figure: '120 km', unit: 'of trails', about: 'World Cup downhill track, with easier lines beside it.', link: 'https://bikepark.saalfelden-leogang.com/en' },
    { name: 'Sölden', where: 'Austria', at: [11.01, 46.97], figure: '30 km', unit: 'of singletrack', about: 'Gondolas up to 2,787 m, natural singletrack and enduro routes.', link: 'https://soelden.com/biking' },
    { name: 'Singltrek pod Smrkem', where: 'Czechia', at: [15.23, 50.93], figure: '55 km', unit: 'of trails', about: 'Flowing forest singletrack around Mount Smrk.', link: 'https://www.visitczechia.com/en-US/Things-to-Do/Places/Summer-Sports/Cycling/s-singltrek-pod-smrkem' },
    { name: 'Bielsko-Biała', where: 'Poland', at: [19.03, 49.81], figure: '50 km', unit: 'of trails', about: 'The Enduro Trails network on the hills beside the city.', link: 'https://trailforks.com/region/enduro-trails', from: TF },
    { name: 'BikePark Wales', where: 'United Kingdom', at: [-3.38, 51.75], figure: '40+', unit: 'trails', about: 'Minibus uplift to the summit, open all year.', link: 'https://www.bikeparkwales.com/' },
    { name: 'Tweed Valley', where: 'Scotland, United Kingdom', at: [-3.19, 55.65], figure: '75 km', unit: 'at Glentress', about: 'Trail centre loops at Glentress, technical downhill at Innerleithen.', link: 'https://forestryandland.gov.scot/visit/forest-parks/tweed-valley-forest-park/mountain-biking', top: true },
    { name: 'Trysil', where: 'Norway', at: [12.37, 61.36], figure: '30+ km', unit: 'at Gullia', about: 'Playful trails for all levels in the Gullia area.', link: 'https://trysil.com/en/Do/Summer/biking' },
    { name: 'Åre', where: 'Sweden', at: [13.08, 63.4], figure: '40', unit: 'bike trails', about: 'Lift-served bike park with up to 853 m of vertical, open in summer.', link: 'https://www.skistar.com/en/ski-destinations/are/summer-in-are/biking/are-bike-park/', top: true, phone: true },
    { name: 'Zona Zero, Aínsa', where: 'Spain', at: [0.14, 42.42], figure: '1,000+ km', unit: 'of trails', about: 'Old Pyrenean paths brought back to life for enduro.', link: 'https://www.bike-magazin.de/en/tours/europe/zona-zero-the-best-enduro-area-in-spain/', from: 'BIKE magazine' },
    { name: 'Madeira', where: 'Portugal', at: [-16.91, 32.65], figure: '1,800 m', unit: 'peaks', about: 'Steep island trails, all year. Check the permit rules before you ride.', link: 'https://www.visitmadeira.com/en-gb/what-to-do/activities/search/mountain-biking', top: true },
    { name: 'Thessaloniki', where: 'Greece', at: [22.94, 40.64], figure: '235 km', unit: 'of trails', about: 'Seich Sou forest and Mount Hortiatis, right above the city.', link: 'https://trailforks.com/region/thessaloniki', from: TF, top: true },
    { name: 'Troodos', where: 'Cyprus', at: [32.88, 34.92], figure: '45 km', unit: 'of trails', about: 'Pine forest mountains, with trails starting as high as 1,820 m.', link: 'https://trailforks.com/region/troodos', from: TF, top: true },
  ] },
  { region: 'Africa', places: [
    { name: 'High Atlas', where: 'Morocco', at: [-7.92, 31.14], figure: '255 km', unit: 'across Morocco', about: 'Mule paths between mountain villages. The figure is for the whole country.', link: 'https://www.trailforks.com/region/morocco', from: TF },
    { name: 'Stellenbosch', where: 'South Africa', at: [18.87, -33.93], figure: '675 km', unit: 'of trails', about: 'Mountain and vineyard trails, including Jonkershoek.', link: 'https://trailforks.com/region/stellenbosch', from: TF, top: true, phone: true },
  ] },
  { region: 'Asia', places: [
    { name: 'Mustang', where: 'Nepal', at: [83.73, 28.78], figure: '700 km', unit: 'across Nepal', about: 'High Himalayan descents around Jomsom. The figure is for the whole country.', link: 'https://trailforks.com/region/nepal', from: TF, top: true, phone: true },
    { name: 'Chiang Mai', where: 'Thailand', at: [98.99, 18.79], figure: '93', unit: 'trails', about: 'Jungle descents from Doi Suthep, next to the city.', link: 'https://trailforks.com/region/thailand', from: TF, top: true },
    { name: 'Fujimi Panorama', where: 'Japan', at: [138.24, 35.91], figure: '8 km', unit: 'longest descent', about: 'Gondola bike park with 730 m of vertical, April to November.', link: 'http://www.fujimipanorama.com/mtb/en/', top: true },
  ] },
  { region: 'Oceania', places: [
    { name: 'Rotorua', where: 'New Zealand', at: [176.25, -38.14], figure: '180+ km', unit: 'of trails', about: 'Whakarewarewa Forest, with shuttles to the high points.', link: 'https://www.rotoruanz.com/visit/things-to-do/whakarewarewa-forest-mountain-biking', top: true },
    { name: 'Queenstown', where: 'New Zealand', at: [168.66, -45.03], figure: '450 m', unit: 'vertical', about: 'A gondola from town straight to the trails, September to May.', link: 'https://queenstown.skyline.co.nz/things-to-do/mountain-bike-uplift/bike-park-info' },
    { name: 'Blue Derby', where: 'Tasmania, Australia', at: [147.8, -41.15], figure: '135 km', unit: 'of trails', about: 'Purpose-built singletrack in rainforest around an old mining town.', link: 'https://www.discovertasmania.com.au/things-to-do/outdoor-and-adventure/bluederbymtbtrails/', top: true },
    { name: 'Maydena', where: 'Tasmania, Australia', at: [146.63, -42.76], figure: '80+ km', unit: 'of trails', about: 'Shuttle bike park with 820 m of vertical and more than 85 trails.', link: 'https://www.maydenabikepark.com/trails/' },
  ] },
];
