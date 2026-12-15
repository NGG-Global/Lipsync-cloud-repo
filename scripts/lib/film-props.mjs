// Input props of the film for every scripted render: the lip-sync clips and the silent reaction
// segments that are usable right now, both read from their manifests and checked against the files.
import {describeSnapshot, lipsyncSnapshot} from './lipsync-snapshot.mjs';
import {describeSilent, silentSnapshot} from './silent-snapshot.mjs';

export const filmProps = (timeline, {quiet = false} = {}) => {
	const lip = lipsyncSnapshot(timeline);
	const silent = silentSnapshot();
	if (!quiet) {
		console.log(describeSnapshot(lip));
		console.log(describeSilent(silent));
	}
	return {lip, silent, props: {lipsync: lip.snapshot, silent: silent.snapshot}};
};
