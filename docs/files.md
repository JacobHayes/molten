# Files

Files (`apps/files`) is what a forge keeps: pictures, documents, notes, sound and video, in folders. It is an app
like any other, installed from the catalog under Manage, and a forge may change its copy or put another in its
place.

## For people

- **Add** files with Upload, or by dropping them on the page: several at once, from a phone or a desktop. They
  land in the folder that is open, three on their way at a time, each with how far it is. A file can be up to
  8 MB (8,388,608 bytes: the page shows sizes in MB of 1,024 kB, so the most reads 8 MB), and the page says so
  before it sends anything of one that is larger. A file that could not be sent says so and goes at another try,
  and several that failed go together with "Try all again". Nothing of a file is kept until all of it is, so a
  try that failed leaves no file behind, seen or unseen.
- **A whole folder** comes with its folders: with Upload folder on a desktop, or by being dropped. Where the shell
  takes drops (`molten.onDrop`) it reads the folder and hands the page each file with the folders it came in. A
  page in a sandboxed frame is not let read a dropped folder itself in Chromium, and then says to use Upload
  folder. A phone's browser picks no folders. For somebody who does not keep the folders, the files all land in
  the folder that is open.
- **Look** at a file by pressing it: pictures, text and Markdown, sound and video are shown in the page, and a
  CSV as a table. A file comes whole, so one of some size shows how far it is. Sound or video that is stepped
  onto with the arrows, or that a link led to, is fetched only when it is asked to play. A PDF opens in a tab of
  its own with "Open in a new tab", because a browser shows none inside a sandboxed frame; a browser with no PDF
  viewer of its own is offered the download. A picture of a kind that few browsers draw (a phone's HEIC, a TIFF)
  says that it has no preview and offers its download, without being fetched first; Apple's browsers draw it.
  Anything else offers its download. A picture's mark in the list is a small one of it that is kept with the
  file, so a list of pictures downloads none of them.
- **Write**: New note makes a small text file and opens it to be written in, and Edit does the same for any small
  text file that is yours to change. Ctrl+S or Cmd+S saves. A name with no ending gets `.md`. Two people can
  write in one note: what the other saved is put into what is typed, line by line, and the foot of the file says
  who it was. Where both changed the same line, both versions are kept, the writer's own first, and that is said
  with the line, to be tidied before saving. Nothing is saved over what somebody else wrote. A note has up to
  32,000 characters.
- **Organise**: folders in folders, rename, move, delete. A file is also moved by dragging it onto a folder. Find
  looks in file names across every folder, and in what notes and small text files say. Two files in a folder do
  not share a name: a file added under a taken name becomes `notes (2).md`, and a rename or move onto a taken
  name is refused where it is asked. A name has no slash in it. The page sees to this, not the app, so an agent's
  moves can still make two of a name.
- **Several at once**: Select chooses files, to Move, Delete, Bring back or Download them together. Several files
  download as one zip, and so does a folder ("Download as a zip"), with its folders in it. The zip is put
  together from the files as the browser has them, one in the page's memory at a time, and can be up to 400 MB,
  or 100 MB on a phone: more than that is said, with how much it is, before anything is fetched.
- **Remove a folder**: an empty one just goes. One with things in it asks first. By default what is in it moves up
  one level, and a checkbox deletes the files in it as well, which puts them in Deleted. Either way Undo puts the
  same folder back with what was in it.
- **Recent files** is a widget for the home screen. Pressing a file there opens it in Files. A note that was
  written in since counts as new again.

| Role | May |
| --- | --- |
| viewer | read and download every file |
| participant | also add files, and rename, move, delete and bring back the ones they added |
| editor, admin | also do that to anybody's file, make, rename, move and remove folders, and delete deleted files for good |

### Deleted

Deleting takes a file out of sight and keeps all of it. Whoever deleted it can undo that at once, and whoever may
delete a file opens it, downloads it or brings it back from "Deleted" for 30 days; each file there says how many
days it has left. Bringing a file back puts it in the folder it was in, and puts back the folders that were
removed since (for an editor or an admin; for a participant it lands at the top). A file whose folder was removed
says which of the two it will be, in its row, before anything is pressed. A folder that comes back where
another of its name was made meanwhile becomes `Trip (2)`.

After its 30 days a deleted file goes for good by itself. An editor or an admin can do that sooner: "Delete for
good" on one file or on several that are selected, or "Empty Deleted" for all of them. It is asked first, with how
much it frees, because the node then frees the bytes and nothing brings them back. A link to a file that is gone
opens Files with no file.

The foot of the page says how much the forge keeps: the files, and beside them what is in Deleted and not gone
yet. That is the sum of the files' sizes, not what the node's disk holds.

The folder or file that is open is in the address (`at`: a folder's id, or `file:<id>`), so Back closes a file
and then goes up a folder, a reload comes back to it, and a link to it can be sent. The sort order is kept for the
browser tab (`molten.keep`).

## For an agent

Files are records, so an agent with the node's tools reads and writes them as whoever it acts for.

- List `File` records: `name`, `folder` (the id of a `Folder`, or `""` for the top), `kind` (the media type),
  `size`, `owner`, and `status`: `Kept` is what people see, `Trashed` is in Deleted with `goes` saying when it
  goes for good, and `Gone` is a file that was deleted for good, of which only the name is left.
- A small text file (up to 32,000 characters, which is what `len` counts: notes, Markdown, CSV, JSON) has its
  whole text in `text`, and `size` is that many characters. Listing is reading. A small file that says no media
  type and has no ending the page knows is stored this way too when it is valid UTF-8.
- `File.write { name, folder, kind, text }` makes such a file, under an id of the agent's choosing.
  `File.rewrite { text }` changes what one says. `rename`, `move_to { folder }`, `trash` and `restore` are as for
  people. A file counts its rewrites in `rev` and names who made the last in `changed_by`. `rewrite { text, rev }`
  with the `rev` the new text was written from is refused if the file was rewritten since, which is how the page
  keeps two writers from saving over each other; without `rev` it replaces whatever is there.
- `File.purge {}` deletes a deleted file for good (editors and admins): it becomes `Gone`, with no `bytes`, an
  empty `text` and `small`, and a `size` of 0. The app makes `lapse` itself when a file's 30 days are over, to
  the same end. `File.age {}` gives a file that was deleted before files had those days its 30 days from now; the
  page asks for it for whoever may change the file.
- A larger or binary file has an empty `text` and its bytes in `bytes`, which a record shows as `{ hash, size }`:
  the SHA-256 and the count of what the node keeps. `size` beside it is what whoever sent the file said. A program
  with a token reads the bytes with `GET …/tdata/File('<id>')/$value` and adds a file by asking for an address
  (`POST` on that path with `{ "input": { name, folder, kind, size } }`) and sending the bytes there with `PUT`
  and the headers it was given. The node's tools for agents send and read no bytes. `bytes` is an optional field,
  and the tools' `find` can ask for it: the files that have bytes, or that have none.
- `File.small` is a small picture of a picture: a `data:image/(jpeg|png|webp);base64` address of at most 12,000
  characters that lists show in place of the picture. `File.picture { small }` sets it, by the owner or an editor,
  and `""` clears it. The page makes one as a picture is sent and fills it in for pictures that lack one.
- `Folder.add { name, parent }`, `rename`, `move_to { parent }` and `drop` are for editors and admins, and so is
  `Folder.restore`, which puts a folder that was dropped back where it was.

## A reference to a file

A file is `{ app, file }`: the name of the forge's Files app (`files_<forge id>` for the copy from the catalog)
and the id of the `File` record. Neither changes when the file is renamed or moved. Another app keeps that in its
own records, and its page opens the file for the person with:

```js
molten.navigate({ app: "files_home", at: "file:<id>" });   // or at: "<folder id>"
```

That is the place in the address ([shell.md](shell.md), "A place in an app"). The older
`navigate({ app, with: { file } })`, which Files hears with `molten.onArrive`, still works.

## How the bytes are kept

`File.bytes` is a `Blob`: a file that the node keeps for the record, up to 8 MiB. The bytes come with the move
that makes the File (`add`), so a file is there whole or it is not there. No move puts other bytes on a File, and
the node keeps a record's bytes for as long as `bytes` names them, so a file that is deleted has them until
`purge` or `lapse` sets `bytes` to none. That is when the node frees them. If the app is rewound to a version
from before a file went, the file is still gone. The page cannot reach the node from its
frame, and has the shell send and read them ([shell.md](shell.md), "Files"): `molten.upload("File", id, file,
{ input: { name, folder, kind, size }, onProgress })` and `molten.file("File", id, { type })`, which answers with
a Blob that the page shows from an address of its own making or hands to `molten.save`. The node keeps no media
type, so `kind` is the record's to say. Who may add a file is who may make `add`, and everybody who reads the
record reads its bytes.

A small text file is not sent that way: `write` keeps it in `text`, where an agent reads it by listing.

Files were once kept in `Part` records, pieces of base64 text made by `begin`, `Part.put` and `finish`, when the
gateway passed on no file. The page makes none any more and still reads a file that has `parts` above 0. The
record type and those moves stay in the app, because a record type cannot be taken out of one. Deleting such a
file for good takes its record out of sight and leaves its `Part` records as they are: no move empties one.
